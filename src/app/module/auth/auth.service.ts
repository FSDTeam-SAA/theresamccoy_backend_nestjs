import { refreshCookieOptions } from './refresh-cookie';
import { randomInt, createHash, randomBytes } from 'crypto';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import * as jwt from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as bcrypt from 'bcrypt';
import { Response } from 'express';
import { Model } from 'mongoose';
import sendMailer from 'src/app/helpers/sendMailer';
import config from '../../config';
import { User, UserDocument } from '../user/entities/user.entity';
import { CreateAuthDto } from './dto/create-auth.dto';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    private readonly jwtService: jwt.JwtService,
  ) {}

  async register(CreateAuthDto: CreateAuthDto) {
    if (!['bookkeeper', 'business'].includes(CreateAuthDto.role ?? 'business'))
      throw new HttpException('Invalid registration role', 400);
    if (typeof CreateAuthDto.email !== 'string')
      throw new HttpException('Email must be a string', 400);
    const user = await this.userModel.findOne({
      email: { $eq: CreateAuthDto.email },
    });
    if (user) {
      throw new HttpException('User already exists', 400);
    }
    const newUser = await this.userModel.create({
      firstName: CreateAuthDto.firstName,
      lastName: CreateAuthDto.lastName,
      email: CreateAuthDto.email,
      password: CreateAuthDto.password,
      role: CreateAuthDto.role ?? 'business',
      ...((CreateAuthDto.role ?? 'business') === 'business' &&
      CreateAuthDto.companyName
        ? { companyName: CreateAuthDto.companyName }
        : {}),
      ...(config.auth.requireEmailVerification
        ? { isEmailVerified: false }
        : { isEmailVerified: true, emailVerifiedAt: new Date() }),
    });
    if (config.auth.requireEmailVerification) {
      // Best effort: the account exists either way and the user can resend.
      await this.issueEmailVerification(newUser).catch((error: unknown) =>
        this.logger.error(
          `Verification email to ${newUser.email} failed: ${String(error)}`,
        ),
      );
    }
    return newUser;
  }

  /** Generates a 6-digit code (stored hashed, 1 h expiry) and emails it. */
  private async issueEmailVerification(user: UserDocument) {
    const code = randomInt(100000, 1000000).toString();
    await this.userModel.updateOne(
      { _id: user._id },
      {
        $set: {
          emailOtpHash: createHash('sha256').update(code).digest('hex'),
          emailOtpExpiry: new Date(Date.now() + 60 * 60 * 1000),
          emailOtpSentAt: new Date(),
          emailOtpAttempts: 0,
        },
      },
    );
    if (!config.email.host && config.env === 'development') {
      // Local dev without SMTP: surface the code in the server log only.
      this.logger.warn(
        `[dev] Email verification code for ${user.email}: ${code}`,
      );
      return;
    }
    await sendMailer(
      user.email,
      'Verify your email',
      `<div style="font-family: Arial; text-align: center;">
        <h2 style="color:#4f46e5;">Verify your email</h2>
        <p>Your verification code is:</p>
        <h1 style="letter-spacing:4px;">${code}</h1>
        <p>This code will expire in 1 hour.</p>
      </div>`,
    );
  }

  async resendEmailVerification(email: string) {
    if (typeof email !== 'string')
      throw new HttpException('Email must be a string', 400);
    const generic = {
      message:
        'If the account exists and is unverified, a new code has been sent',
    };
    const user = await this.userModel
      .findOne({ email: { $eq: email } })
      .select('+emailOtpSentAt');
    // Same response for unknown/verified accounts: no account enumeration.
    if (!user || user.isEmailVerified !== false) return generic;
    if (
      user.emailOtpSentAt &&
      Date.now() - user.emailOtpSentAt.getTime() < 60000
    )
      throw new HttpException(
        'Wait 60 seconds before requesting another code',
        429,
      );
    await this.issueEmailVerification(user);
    return generic;
  }

  async confirmEmailVerification(email: string, otp: string) {
    if (typeof email !== 'string' || typeof otp !== 'string')
      throw new HttpException('Email and code must be strings', 400);
    // Atomic single-use consumption, mirroring the password-reset OTP.
    const user = await this.userModel.findOneAndUpdate(
      {
        email: { $eq: email },
        isEmailVerified: false,
        emailOtpHash: createHash('sha256').update(otp).digest('hex'),
        emailOtpExpiry: { $gt: new Date() },
        emailOtpAttempts: { $lt: 5 },
      },
      {
        $set: { isEmailVerified: true, emailVerifiedAt: new Date() },
        $unset: { emailOtpHash: '', emailOtpExpiry: '', emailOtpSentAt: '' },
      },
      { new: true },
    );
    if (!user) {
      await this.userModel.updateOne(
        {
          email: { $eq: email },
          isEmailVerified: false,
          emailOtpAttempts: { $lt: 5 },
        },
        { $inc: { emailOtpAttempts: 1 } },
      );
      throw new HttpException(
        'Invalid, expired or exhausted code; request a new one',
        400,
      );
    }
    return { message: 'Email verified successfully', email: user.email };
  }

  async login(loginDto: { email: string; password: string }, res: Response) {
    if (typeof loginDto.email !== 'string')
      throw new HttpException('Email must be a string', 400);
    const user = await this.userModel
      .findOne({ email: { $eq: loginDto.email } })
      .select('+password');
    if (!user) {
      throw new HttpException('User not found', 404);
    }

    if (user.status !== 'active')
      throw new HttpException('Account is suspended', 403);
    const isPasswordMatch = await bcrypt.compare(
      loginDto.password,
      user.password,
    );
    if (!isPasswordMatch) {
      throw new HttpException('Incorrect password', 401);
    }
    // Checked after the password so unverified status isn't disclosed to guessers.
    if (user.isEmailVerified === false)
      throw new HttpException(
        {
          message: 'Verify your email before signing in',
          code: 'EMAIL_NOT_VERIFIED',
        },
        403,
      );

    const accessToken = this.jwtService.sign(
      {
        id: user._id,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion ?? 0,
      },
      {
        secret: config.jwt.accessTokenSecret,
        expiresIn: config.jwt.accessTokenExpires as any,
      } as jwt.JwtSignOptions,
    );
    const refreshToken = this.jwtService.sign(
      {
        id: user._id,
        email: user.email,
        role: user.role,
        tokenVersion: user.tokenVersion ?? 0,
      },
      {
        secret: config.jwt.refreshTokenSecret,
        expiresIn: config.jwt.refreshTokenExpires as any,
      } as jwt.JwtSignOptions,
    );
    const refreshPayload = this.jwtService.decode<{ exp: number }>(
      refreshToken,
    );
    res.cookie('refreshToken', refreshToken, {
      ...refreshCookieOptions(),
      maxAge: Math.max(0, refreshPayload.exp * 1000 - Date.now()),
    });

    const safeUser = user.toObject() as unknown as Record<string, unknown>;
    for (const key of [
      'password',
      'otp',
      'otpExpiry',
      'verifiedForget',
      'resetTokenHash',
      'resetTokenExpiry',
      'otpAttempts',
      'tokenVersion',
    ])
      delete safeUser[key];
    return { accessToken, user: safeUser };
  }

  async refresh(refreshToken: string | undefined) {
    if (!refreshToken)
      throw new HttpException('Refresh token is required', 401);
    let payload: { id: string; tokenVersion?: number };
    try {
      payload = this.jwtService.verify(refreshToken, {
        secret: config.jwt.refreshTokenSecret,
      });
    } catch {
      throw new HttpException('Invalid or expired refresh token', 401);
    }
    const user = await this.userModel.findById(payload.id);
    if (
      !user ||
      user.status !== 'active' ||
      (payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)
    )
      throw new HttpException('User is unavailable', 401);
    return {
      accessToken: this.jwtService.sign(
        {
          id: user._id,
          email: user.email,
          role: user.role,
          tokenVersion: user.tokenVersion ?? 0,
        },
        {
          secret: config.jwt.accessTokenSecret,
          expiresIn: config.jwt.accessTokenExpires as any,
        } as jwt.JwtSignOptions,
      ),
    };
  }

  async forgotPassword(email: string) {
    if (typeof email !== 'string')
      throw new HttpException('Email must be a string', 400);
    const user = await this.userModel.findOne({ email: { $eq: email } });
    if (!user) throw new HttpException('Email not found', 404);

    if (user.otpSentAt && Date.now() - user.otpSentAt.getTime() < 60000)
      throw new HttpException(
        'Wait 60 seconds before requesting another OTP',
        429,
      );
    user.otpSentAt = new Date();
    const generateOtpNumber = randomInt(100000, 1000000);

    user.otp = createHash('sha256')
      .update(generateOtpNumber.toString())
      .digest('hex');
    user.verifiedForget = false;
    user.resetTokenHash = undefined;
    user.resetTokenExpiry = undefined;
    user.otpAttempts = 0;
    user.otpExpiry = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();

    const html = `
    <div style="font-family: Arial; text-align: center;">
      <h2 style="color:#4f46e5;">Password Reset OTP</h2>
      <p>Your OTP code is:</p>
      <h1 style="letter-spacing:4px;">${generateOtpNumber}</h1>
      <p>This code will expire in 1 hour.</p>
    </div>
  `;

    await sendMailer(user.email, 'Reset Password OTP', html);

    return { message: 'Check your email for OTP' };
  }

  async verifyEmail(email: string, otp: string) {
    if (typeof email !== 'string')
      throw new HttpException('Email must be a string', 400);
    if (typeof otp !== 'string')
      throw new HttpException('OTP must be a string', 400);
    const resetToken = randomBytes(32).toString('hex');
    // Consume OTP once, atomically. Concurrent verification cannot issue two proofs.
    const user = await this.userModel.findOneAndUpdate(
      {
        // Explicit equality keeps input a value, never a MongoDB operator object.
        email: { $eq: email },
        otp: createHash('sha256').update(otp).digest('hex'),
        otpExpiry: { $gt: new Date() },
        otpAttempts: { $lt: 5 },
      },
      {
        $unset: { otp: '', otpExpiry: '' },
        $set: {
          verifiedForget: true,
          resetTokenHash: createHash('sha256').update(resetToken).digest('hex'),
          resetTokenExpiry: new Date(Date.now() + 10 * 60 * 1000),
        },
      },
      { new: true },
    );
    if (!user) {
      await this.userModel.updateOne(
        {
          email: { $eq: email },
          otp: { $exists: true },
          otpAttempts: { $lt: 5 },
        },
        { $inc: { otpAttempts: 1 } },
      );
      throw new HttpException(
        'Invalid, expired or exhausted OTP; request a new code',
        400,
      );
    }
    return {
      message: 'OTP verified successfully',
      resetToken,
      expiresInSeconds: 600,
    };
  }

  async resetPasswordChange(
    email: string,
    newPassword: string,
    resetToken: string,
  ) {
    if (typeof email !== 'string')
      throw new HttpException('Email must be a string', 400);
    if (typeof resetToken !== 'string' || !resetToken)
      throw new HttpException('Reset token is required', 400);
    const password = await bcrypt.hash(newPassword, config.bcryptSaltRounds);
    // Password and one-time proof change in one write; query updates do not run save hooks.
    const user = await this.userModel.findOneAndUpdate(
      {
        email: { $eq: email },
        resetTokenHash: createHash('sha256').update(resetToken).digest('hex'),
        resetTokenExpiry: { $gt: new Date() },
      },
      {
        $unset: {
          resetTokenHash: '',
          resetTokenExpiry: '',
          otp: '',
          otpExpiry: '',
        },
        $set: { password, verifiedForget: false },
        $inc: { tokenVersion: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!user) throw new HttpException('Invalid or expired reset token', 400);
    return { message: 'Password reset successfully' };
  }

  async changePassword(
    userId: string,
    oldPassword: string,
    newPassword: string,
  ) {
    const user = await this.userModel.findById(userId).select('+password');
    if (!user) throw new HttpException('User not found', 404);
    const isMatch = await bcrypt.compare(oldPassword, user.password);

    if (!isMatch) throw new HttpException('Invalid old password', 400);

    if (oldPassword === newPassword)
      throw new HttpException(
        'New password cannot be same as old password',
        400,
      );

    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.password = newPassword;
    await user.save();

    return { message: 'Password changed successfully' };
  }
}
