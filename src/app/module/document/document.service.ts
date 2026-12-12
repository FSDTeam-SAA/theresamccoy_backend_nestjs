import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { fileUpload } from '../../helpers/fileUploder';
import {
  Engagement,
  EngagementDocument,
} from '../engagement/entities/engagement.entity';
import {
  DOCUMENT_CATEGORIES,
  DocumentCategory,
  VaultDocument,
  VaultDocumentDoc,
} from './document.entity';

interface Actor {
  id: string;
  role: string;
}

@Injectable()
export class DocumentService {
  constructor(
    @InjectModel(VaultDocument.name)
    private readonly docs: Model<VaultDocumentDoc>,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<EngagementDocument>,
  ) {}

  private oid(id: string, label = 'id'): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException(`Invalid ${label}`);
    }
    return new Types.ObjectId(id);
  }

  private async isParticipant(engagementId: Types.ObjectId, userId: string) {
    const e = await this.engagements
      .findById(engagementId)
      .select('businessId bookkeeperId')
      .lean();
    if (!e) return false;
    return [e.businessId, e.bookkeeperId].some((x) => String(x) === userId);
  }

  /** Owner, admin, or (for engagement documents) a participant. */
  private async assertCanRead(doc: VaultDocumentDoc, actor: Actor) {
    if (actor.role === 'admin' || String(doc.ownerId) === actor.id) return;
    if (
      doc.engagementId &&
      (await this.isParticipant(doc.engagementId, actor.id))
    ) {
      return;
    }
    throw new ForbiddenException('You do not have access to this document');
  }

  private async load(id: string): Promise<VaultDocumentDoc> {
    const doc = await this.docs.findById(this.oid(id, 'document id'));
    if (!doc) throw new NotFoundException('Document not found');
    return doc;
  }

  private view(doc: VaultDocumentDoc) {
    const latest = doc.versions[doc.versions.length - 1];
    return {
      _id: doc._id,
      title: doc.title,
      category: doc.category,
      engagementId: doc.engagementId ?? null,
      ownerId: doc.ownerId,
      versionCount: doc.versions.length,
      latest: latest && {
        originalName: latest.originalName,
        mime: latest.mime,
        size: latest.size,
        uploadedAt: latest.uploadedAt,
      },
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  async create(
    actor: Actor,
    file: Express.Multer.File | undefined,
    body: { title?: string; category?: string; engagementId?: string },
  ) {
    if (!file) throw new BadRequestException('A file is required');
    const category = (body.category ?? 'other') as DocumentCategory;
    if (!DOCUMENT_CATEGORIES.includes(category)) {
      throw new BadRequestException('Invalid category');
    }
    let engagementId: Types.ObjectId | undefined;
    if (body.engagementId) {
      engagementId = this.oid(body.engagementId, 'engagement id');
      if (
        actor.role !== 'admin' &&
        !(await this.isParticipant(engagementId, actor.id))
      ) {
        throw new ForbiddenException('You are not part of this engagement');
      }
    }
    const { key } = await fileUpload.uploadPrivate(file);
    const doc = await this.docs.create({
      ownerId: new Types.ObjectId(actor.id),
      engagementId,
      category,
      title: (body.title?.trim() || file.originalname).slice(0, 160),
      versions: [this.version(actor, key, file)],
    });
    return this.view(doc);
  }

  private version(actor: Actor, key: string, file: Express.Multer.File) {
    return {
      key,
      originalName: file.originalname,
      mime: file.mimetype,
      size: file.size,
      uploadedBy: new Types.ObjectId(actor.id),
      uploadedAt: new Date(),
    };
  }

  async addVersion(actor: Actor, id: string, file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    const doc = await this.load(id);
    await this.assertCanRead(doc, actor);
    const { key } = await fileUpload.uploadPrivate(file);
    doc.versions.push(this.version(actor, key, file));
    await doc.save();
    return this.view(doc);
  }

  async list(
    actor: Actor,
    q: {
      engagementId?: string;
      category?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = Math.max(1, q.page || 1);
    const limit = Math.min(50, Math.max(1, q.limit || 20));
    const filter: Record<string, unknown> = {};
    if (q.engagementId) {
      const eid = this.oid(q.engagementId, 'engagement id');
      if (
        actor.role !== 'admin' &&
        !(await this.isParticipant(eid, actor.id))
      ) {
        throw new ForbiddenException('You are not part of this engagement');
      }
      filter.engagementId = eid;
    } else if (actor.role !== 'admin') {
      filter.ownerId = new Types.ObjectId(actor.id);
    }
    if (q.category) {
      if (!DOCUMENT_CATEGORIES.includes(q.category as DocumentCategory)) {
        throw new BadRequestException('Invalid category');
      }
      filter.category = q.category;
    }
    const [rows, total] = await Promise.all([
      this.docs
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      this.docs.countDocuments(filter),
    ]);
    return {
      data: rows.map((d) => this.view(d)),
      meta: { page, limit, total },
    };
  }

  async download(actor: Actor, id: string, version?: number) {
    const doc = await this.load(id);
    await this.assertCanRead(doc, actor);
    const idx = version ? version - 1 : doc.versions.length - 1;
    const v = doc.versions[idx];
    if (!v) throw new NotFoundException('Version not found');
    const obj = await fileUpload.getObject(v.key);
    return { version: v, body: obj.Body };
  }

  async remove(actor: Actor, id: string) {
    const doc = await this.load(id);
    if (actor.role !== 'admin' && String(doc.ownerId) !== actor.id) {
      throw new ForbiddenException('Only the owner can delete a document');
    }
    for (const v of doc.versions) {
      await fileUpload.deleteFromS3(v.key).catch(() => undefined);
    }
    await doc.deleteOne();
    return { _id: id };
  }
}
