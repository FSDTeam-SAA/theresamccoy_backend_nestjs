import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import config from '../../config';
import { JwtPayload } from '../../middlewares/auth.guard';
import { DocumentService } from '../document/document.service';
import {
  Engagement,
  EngagementDocument,
} from '../engagement/entities/engagement.entity';
import { EngagementService } from '../engagement/engagement.service';
import { User } from '../user/entities/user.entity';
import { DocusignClient, EnvelopeSigner } from './docusign.client';
import { isDocusignEnabled } from './docusign.config';
import { ANCHORS, renderContractPdf } from './contract-pdf';

/** Recipient ids in the envelope; routing order makes the bookkeeper sign first. */
const RECIPIENT = { bookkeeper: '1', business: '2' } as const;

type Role = 'bookkeeper' | 'business';

const idOf = (value: unknown) =>
  typeof value === 'object' && value && '_id' in value
    ? String(value._id)
    : String(value);

const fullName = (u?: { firstName?: string; lastName?: string } | null) =>
  `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim() || 'Participant';

/**
 * Electronic contract signing (ADR-0004). The envelope is created on first
 * use; each signer opens an embedded ceremony inside the platform. Signature
 * state is always read back from DocuSign (after the signer returns, and on
 * each verified Connect callback), never trusted from a request.
 */
@Injectable()
export class DocusignService {
  private readonly logger = new Logger(DocusignService.name);

  constructor(
    private readonly client: DocusignClient,
    private readonly engagementService: EngagementService,
    private readonly documents: DocumentService,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<EngagementDocument>,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  private assertEnabled() {
    if (!isDocusignEnabled())
      throw new ServiceUnavailableException(
        'Electronic signing is not enabled',
      );
  }

  /** The role this actor plays in the engagement, or a 403. */
  private async participant(id: string, actor: JwtPayload) {
    const engagement = await this.engagementService.findOne(id, actor);
    const role: Role | null =
      actor.role === 'bookkeeper' && idOf(engagement.bookkeeperId) === actor.id
        ? 'bookkeeper'
        : actor.role === 'business' && idOf(engagement.businessId) === actor.id
          ? 'business'
          : null;
    if (!role) throw new ForbiddenException();
    return { engagement, role };
  }

  /**
   * Opens the signing ceremony for the caller. Creates the envelope the first
   * time anyone asks. Each party may only sign when it is their turn.
   */
  async signingUrl(id: string, actor: JwtPayload) {
    this.assertEnabled();
    const { engagement, role } = await this.participant(id, actor);
    const turn = role === 'bookkeeper' ? 'contacted' : 'bookkeeper_signed';
    if (engagement.status !== turn)
      throw new ConflictException(
        role === 'business' && engagement.status === 'contacted'
          ? 'The bookkeeper must sign first'
          : 'This contract cannot be signed at this stage',
      );

    const envelopeId = await this.ensureEnvelope(id);
    const [user] = await Promise.all([
      this.users.findById(actor.id).select('firstName lastName email').lean(),
    ]);
    if (!user?.email)
      throw new ConflictException(
        'Your account needs an email address to sign',
      );

    const base =
      role === 'bookkeeper'
        ? `${config.docusign.returnBookkeeperUrl}/dashboard/requests/contracts/${id}`
        : `${config.docusign.returnBusinessUrl}/dashboard/contracts/${id}`;
    const url = await this.client.recipientViewUrl(
      envelopeId,
      {
        recipientId: RECIPIENT[role],
        name: fullName(user),
        email: user.email,
        clientUserId: actor.id,
      },
      `${base}?docusign=1`,
    );
    return { url };
  }

  /**
   * Reads signature state from DocuSign and applies it. Called when the signer
   * returns to the app and from the Connect webhook; safe to repeat.
   */
  async sync(id: string, actor: JwtPayload) {
    this.assertEnabled();
    await this.participant(id, actor);
    return this.syncEnvelope(id);
  }

  /** Connect callback: find the engagement by envelope and refresh it. */
  async syncByEnvelope(envelopeId: string) {
    const engagement = await this.engagements
      .findOne({ docusignEnvelopeId: envelopeId })
      .select('_id')
      .lean();
    if (!engagement) return null;
    return this.syncEnvelope(String(engagement._id));
  }

  async syncEnvelope(id: string) {
    const engagement = await this.engagements.findById(id);
    if (!engagement?.docusignEnvelopeId)
      return { status: engagement?.status, signed: [] as Role[] };

    const signers = await this.client.signers(engagement.docusignEnvelopeId);
    const done = (recipientId: string) =>
      signers.find(
        (s) => s.recipientId === recipientId && s.status === 'completed',
      );
    const signed: Role[] = [];
    // Bookkeeper first: the state machine rejects the business otherwise.
    for (const role of ['bookkeeper', 'business'] as const) {
      const signer = done(RECIPIENT[role]);
      if (!signer) break;
      const result = await this.applyOnce(id, role, signer);
      if (result) signed.push(role);
    }
    const current = await this.engagements.findById(id).lean();
    if (current?.businessSignedAt && !current.signedDocumentIds?.length)
      await this.storeSignedDocuments(id, current.docusignEnvelopeId!);
    return { status: current?.status, signed };
  }

  /** Applies a signature unless it is already recorded; returns whether it was new. */
  private async applyOnce(id: string, role: Role, signer: EnvelopeSigner) {
    const engagement = await this.engagements.findById(id).lean();
    const already =
      role === 'bookkeeper'
        ? engagement?.bookkeeperSignedAt
        : engagement?.businessSignedAt;
    if (already) return false;
    try {
      await this.engagementService.applySignature(id, role, {
        signerName: signer.name?.trim() || role,
        method: 'docusign',
        providerSignedAt: signer.signedDateTime
          ? new Date(signer.signedDateTime)
          : undefined,
      });
      return true;
    } catch (error) {
      // A concurrent callback won the race; that is fine.
      if (error instanceof ConflictException) return false;
      throw error;
    }
  }

  /** Creates the envelope once; a race loser voids its duplicate. */
  private async ensureEnvelope(id: string): Promise<string> {
    const existing = await this.engagements
      .findById(id)
      .select('docusignEnvelopeId')
      .lean();
    if (existing?.docusignEnvelopeId) return existing.docusignEnvelopeId;

    const engagement = await this.engagements
      .findById(id)
      .populate('businessId', 'firstName lastName email')
      .populate('bookkeeperId', 'firstName lastName email');
    if (!engagement) throw new ConflictException('Engagement not found');
    const business = engagement.businessId as unknown as {
      _id: unknown;
      firstName?: string;
      lastName?: string;
      email?: string;
    };
    const bookkeeper = engagement.bookkeeperId as unknown as typeof business;
    if (!business?.email || !bookkeeper?.email)
      throw new ConflictException('Both parties need an email address to sign');

    const pdf = await renderContractPdf({
      engagementId: String(engagement._id),
      projectTitle: engagement.projectTitle,
      projectDetails: engagement.projectDetails,
      contractText: engagement.contractText,
      projectValueCents: engagement.projectValueCents,
      platformFeeCents: engagement.platformFeeCents,
      currency: engagement.currency,
      deadline: engagement.deadline,
      scope: engagement.scopeSummary ?? [],
      bookkeeperName: fullName(bookkeeper),
      businessName: fullName(business),
    });
    const envelopeId = await this.client.createEnvelope({
      emailSubject: `Contract: ${engagement.projectTitle}`.slice(0, 100),
      pdf,
      documentName: 'Engagement contract.pdf',
      connectUrl: config.docusign.connectUrl || undefined,
      signers: [
        {
          recipientId: RECIPIENT.bookkeeper,
          routingOrder: '1',
          name: fullName(bookkeeper),
          email: bookkeeper.email,
          clientUserId: idOf(bookkeeper),
          signAnchor: ANCHORS.bookkeeper.sign,
          dateAnchor: ANCHORS.bookkeeper.date,
        },
        {
          recipientId: RECIPIENT.business,
          routingOrder: '2',
          name: fullName(business),
          email: business.email,
          clientUserId: idOf(business),
          signAnchor: ANCHORS.business.sign,
          dateAnchor: ANCHORS.business.date,
        },
      ],
    });

    const claimed = await this.engagements.updateOne(
      { _id: id, docusignEnvelopeId: { $exists: false } },
      { $set: { docusignEnvelopeId: envelopeId } },
    );
    if (claimed.modifiedCount) return envelopeId;

    // Another request created an envelope first: use theirs, void ours.
    await this.client
      .voidEnvelope(envelopeId, 'Duplicate envelope')
      .catch((error: unknown) =>
        this.logger.warn(`Could not void duplicate envelope: ${String(error)}`),
      );
    const winner = await this.engagements
      .findById(id)
      .select('docusignEnvelopeId')
      .lean();
    if (!winner?.docusignEnvelopeId)
      throw new ConflictException('Could not prepare the contract for signing');
    return winner.docusignEnvelopeId;
  }

  /** Files the signed contract and DocuSign's certificate in the engagement's vault. */
  private async storeSignedDocuments(id: string, envelopeId: string) {
    // Claim first so two callbacks don't both upload.
    const claim = await this.engagements.updateOne(
      { _id: id, 'signedDocumentIds.0': { $exists: false } },
      { $set: { signedDocumentIds: ['pending'] } },
    );
    if (!claim.modifiedCount) return;
    try {
      const engagement = await this.engagements
        .findById(id)
        .select('createdBy projectTitle')
        .lean();
      const owner = String(engagement?.createdBy);
      const title = engagement?.projectTitle ?? 'Contract';
      const [signed, certificate] = await Promise.all([
        this.client.combinedDocument(envelopeId),
        this.client.certificate(envelopeId),
      ]);
      const [a, b] = await Promise.all([
        this.documents.createForEngagement({
          ownerId: owner,
          engagementId: id,
          category: 'contract',
          title: `Signed contract — ${title}`,
          originalName: 'signed-contract.pdf',
          mime: 'application/pdf',
          buffer: signed,
        }),
        this.documents.createForEngagement({
          ownerId: owner,
          engagementId: id,
          category: 'contract',
          title: `Certificate of completion — ${title}`,
          originalName: 'certificate-of-completion.pdf',
          mime: 'application/pdf',
          buffer: certificate,
        }),
      ]);
      await this.engagements.updateOne(
        { _id: id },
        { $set: { signedDocumentIds: [String(a._id), String(b._id)] } },
      );
    } catch (error) {
      // Release the claim so the next sync retries.
      await this.engagements.updateOne(
        { _id: id },
        { $set: { signedDocumentIds: [] } },
      );
      this.logger.error(`Storing signed documents failed: ${String(error)}`);
    }
  }
}
