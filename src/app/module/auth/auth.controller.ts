import { refreshCookieOptions } from './refresh-cookie';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  CreateAuthDto,
  ForgotPasswordDto,
  LoginAuthDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/create-auth.dto';
import type { Request, Response } from 'express';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import AuthGuard from 'src/app/middlewares/auth.guard';
import { RecaptchaProtected } from 'src/app/middlewares/recaptcha.guard';
import { CredentialThrottle } from 'src/app/throttle/throttle.config';
import { SkipThrottle } from '@nestjs/throttler';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @RecaptchaProtected('register')
  @CredentialThrottle('ip')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() CreateAuthDto: CreateAuthDto) {
    const result = await this.authService.register(CreateAuthDto);

    return {
      message: 'User registered successfully',
      data: result,
    };
  }

  @Post('verify-email')
  @CredentialThrottle()
  @ApiOperation({
    summary: 'Confirm the 6-digit email verification code sent at registration',
    description:
      'Not the password-reset flow (that is POST /auth/verify). Login returns 403 with code EMAIL_NOT_VERIFIED until this succeeds.',
  })
  @ApiBody({ type: VerifyEmailDto })
  @HttpCode(HttpStatus.OK)
  async confirmEmail(@Body() dto: VerifyEmailDto) {
    return {
      message: 'Email verified successfully',
      data: await this.authService.confirmEmailVerification(dto.email, dto.otp),
    };
  }

  @Post('resend-verification')
  @CredentialThrottle()
  @ApiOperation({
    summary: 'Resend the email verification code (60-second cooldown)',
  })
  @ApiBody({ type: ForgotPasswordDto })
  @HttpCode(HttpStatus.OK)
  async resendVerification(@Body() dto: ForgotPasswordDto) {
    return {
      message: 'Verification code requested',
      data: await this.authService.resendEmailVerification(dto.email),
    };
  }

  @Post('login')
  @CredentialThrottle()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() createAuthDto: LoginAuthDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(createAuthDto, res);

    return {
      message: 'User logged in successfully',
      data: result,
    };
  }

  @Post('refresh')
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Refresh access token using the login cookie (no token input required)',
    description:
      'Login sets an HttpOnly refreshToken cookie. Browsers and Postman send it automatically. Frontend requests must include credentials. This endpoint does not need a valid access token.',
  })
  @HttpCode(HttpStatus.OK)
  async refresh(@Req() req: Request) {
    return {
      message: 'Access token refreshed successfully',
      data: await this.authService.refresh(req.cookies?.refreshToken),
    };
  }

  @Post('logout')
  @SkipThrottle()
  @ApiOperation({ summary: 'Clear the refresh-token session cookie' })
  @HttpCode(HttpStatus.OK)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('refreshToken', refreshCookieOptions());
    return { message: 'Logged out successfully' };
  }

  @Post('forgot-password')
  @CredentialThrottle()
  @ApiOperation({ summary: 'Send password reset OTP to email' })
  @ApiBody({ type: ForgotPasswordDto })
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() createAuthDto: ForgotPasswordDto) {
    const result = await this.authService.forgotPassword(createAuthDto.email);

    return {
      message: 'Email sent successfully',
      data: result,
    };
  }

  @Post('verify')
  @CredentialThrottle()
  @ApiOperation({ summary: 'Verify OTP sent to email' })
  @ApiBody({ type: VerifyEmailDto })
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() createAuthDto: VerifyEmailDto) {
    const result = await this.authService.verifyEmail(
      createAuthDto.email,
      createAuthDto.otp,
    );
    return {
      message: 'Email verified successfully',
      data: result,
    };
  }

  @Post('reset-password')
  @CredentialThrottle()
  @ApiOperation({ summary: 'Reset password after OTP verification' })
  @ApiBody({ type: ResetPasswordDto })
  @HttpCode(HttpStatus.OK)
  async resetPasswordChange(@Body() CreateAuthDto: ResetPasswordDto) {
    const result = await this.authService.resetPasswordChange(
      CreateAuthDto.email,
      CreateAuthDto.newPassword,
      CreateAuthDto.resetToken,
    );
    return {
      message: 'Password changed successfully',
      data: result,
    };
  }

  @Post('change-password')
  @CredentialThrottle('ip')
  @UseGuards(AuthGuard('bookkeeper', 'business', 'admin'))
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Change password for logged in user' })
  @ApiBody({ type: ChangePasswordDto })
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Body() CreateAuthDto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    const result = await this.authService.changePassword(
      req.user!.id,
      CreateAuthDto.oldPassword,
      CreateAuthDto.newPassword,
    );
    return {
      message: 'Password changed successfully',
      data: result,
    };
  }
}
