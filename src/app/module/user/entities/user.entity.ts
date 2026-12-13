import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { HydratedDocument } from 'mongoose';
import config from '../../../config';
export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true })
export class User {
  @Prop({
    required: [true, 'Full name is required'],
    trim: true,
  })
  firstName!: string;

  @Prop({
    required: [true, 'First name is required'],
    trim: true,
  })
  lastName!: string;

  @Prop({
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true,
  })
  email!: string;

  @Prop({
    required: [true, 'Password is required'],
    minlength: 6,
    select: false,
  })
  password!: string;

  @Prop({
    enum: ['bookkeeper', 'business', 'admin'],
    default: 'business',
  })
  role!: string;

  /** Company name given at business sign-up; pre-fills the intake form. */
  @Prop({ trim: true, maxlength: 200 })
  companyName?: string;

  @Prop()
  phoneNumber!: string;

  @Prop()
  address!: string;

  @Prop()
  profilePicture!: string;

  @Prop()
  otp?: string;

  @Prop()
  otpExpiry?: Date;

  @Prop({ enum: ['active', 'suspended'], default: 'active' })
  status!: string;

  @Prop()
  verifiedForget!: boolean;

  @Prop({ default: 0 })
  tokenVersion!: number;
  @Prop()
  otpSentAt?: Date;
  @Prop()
  resetTokenHash?: string;
  @Prop()
  resetTokenExpiry?: Date;
  @Prop({ default: 0 })
  otpAttempts?: number;

  @Prop()
  stripeAccountId!: string;

  // ── Email verification (separate from the password-reset OTP fields above) ──
  // No default on purpose: self-registered users get `false`; legacy and
  // admin-created accounts have no value and are treated as verified.
  @Prop()
  isEmailVerified?: boolean;
  @Prop()
  emailVerifiedAt?: Date;
  @Prop({ select: false })
  emailOtpHash?: string;
  @Prop({ select: false })
  emailOtpExpiry?: Date;
  @Prop({ select: false })
  emailOtpSentAt?: Date;
  @Prop({ default: 0, select: false })
  emailOtpAttempts?: number;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.pre('save', async function () {
  if (!this.isModified('password')) return;

  this.password = await bcrypt.hash(
    this.password,
    Number(config.bcryptSaltRounds),
  );
});
