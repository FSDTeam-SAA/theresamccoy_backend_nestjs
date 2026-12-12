import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type VaultDocumentDoc = HydratedDocument<VaultDocument>;

export const DOCUMENT_CATEGORIES = [
  'resume',
  'certificate',
  'contract',
  'deliverable',
  'invoice',
  'other',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export interface DocumentVersion {
  key: string;
  originalName: string;
  mime: string;
  size: number;
  uploadedBy: Types.ObjectId;
  uploadedAt: Date;
}

/** Document vault entry (proposal: secure document storage with versioning). */
@Schema({ timestamps: true, collection: 'vault_documents' })
export class VaultDocument {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  ownerId!: Types.ObjectId;

  /** When set, both engagement participants (and admin) can read it. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Engagement' })
  engagementId?: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    enum: DOCUMENT_CATEGORIES,
    default: 'other',
  })
  category!: DocumentCategory;

  @Prop({ required: true, trim: true, maxlength: 160 })
  title!: string;

  @Prop({ type: [Object], default: [] })
  versions!: DocumentVersion[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const VaultDocumentSchema = SchemaFactory.createForClass(VaultDocument);
VaultDocumentSchema.index({ ownerId: 1, updatedAt: -1 });
VaultDocumentSchema.index({ engagementId: 1, updatedAt: -1 });
