import { ReviewAssignmentDto } from './dto/review-assignment.dto';
import { SubmitQuizDto } from './dto/submit-quiz.dto';
import { DomainEvents } from '../../events/domain-events';
import { SettingsService } from '../settings/settings.service';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import buildWhereConditions from 'src/app/helpers/buildWhereConditions';
import { resolveLessonContent } from './lesson-content';
import { fileUpload } from 'src/app/helpers/fileUploder';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';
import { IFilterParams } from 'src/app/helpers/pick';
import {
  Certificate,
  CertificateDocument,
} from '../certificate/entities/certificate.entity';
import {
  AddLessonDto,
  AddModuleDto,
  AddQuizDto,
  AddQuizOptionDto,
  CreateCourseDto,
} from './dto/create-course.dto';
import {
  UpdateCourseDto,
  UpdateLessonDto,
  UpdateModuleDto,
} from './dto/update-course.dto';
import {
  AssignmentSubmission,
  AssignmentSubmissionDocument,
  QuizAttempt,
  Course,
  CourseDocument,
  CourseProgress,
  CourseProgressDocument,
  CourseEnrollment,
  CourseEnrollmentDocument,
  LessonDocument,
  ModuleDocument,
  QuizDocument,
} from './entities/course.entity';

@Injectable()
export class CourseService {
  constructor(
    @InjectModel(QuizAttempt.name)
    private readonly attempts: Model<QuizAttempt>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(CourseProgress.name)
    private readonly progressModel: Model<CourseProgressDocument>,
    @InjectModel(CourseEnrollment.name)
    private readonly enrollmentModel: Model<CourseEnrollmentDocument>,
    @InjectModel(AssignmentSubmission.name)
    private readonly submissionModel: Model<AssignmentSubmissionDocument>,
    @InjectModel(Certificate.name)
    private readonly certificateModel: Model<CertificateDocument>,
    private readonly events: DomainEvents,
    private readonly settings: SettingsService,
  ) {}

  async createCourse(
    createCourseDto: CreateCourseDto,
    file?: Express.Multer.File,
  ) {
    const course = await this.courseModel.findOne({
      name: createCourseDto.name,
    });
    if (course) {
      throw new HttpException('Course already exists', HttpStatus.BAD_REQUEST);
    }

    if (file) {
      const uploadedFile = await fileUpload.uploadToS3(file);
      createCourseDto.photo = uploadedFile.url;
    }

    const result = await this.courseModel.create(createCourseDto);
    return result;
  }

  async getAllCourse(
    params: IFilterParams,
    options: IOptions,
    requesterRole: string,
  ) {
    const { page, limit, skip, sortBy, sortOrder } = paginationHelper(options);
    const whereConditions = buildWhereConditions(params, ['name']);
    if (requesterRole !== 'admin') {
      Object.assign(whereConditions, { status: 'published' });
    }
    const selectFields = requesterRole === 'admin' ? '-__v' : '-__v -modules';
    const courses = await this.courseModel
      .find(whereConditions)
      .select(selectFields)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .exec();
    const total = await this.courseModel.countDocuments(whereConditions);
    return {
      meta: {
        page,
        limit,
        total,
      },
      data: courses,
    };
  }

  async getSingleCourse(
    courseId: string,
    requesterRole: string,
    requesterId?: string,
  ) {
    const query: Record<string, unknown> = { _id: courseId };
    if (requesterRole !== 'admin') query.status = 'published';
    const selectFields =
      requesterRole === 'admin'
        ? '-__v'
        : '-__v -modules.lessons.quizzes.answer';
    const course = await this.courseModel.findOne(query).select(selectFields);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }
    if (requesterRole !== 'admin') {
      if (!requesterId) throw new HttpException('Enrollment is required', 403);
      await this.checkEnrollment(requesterId, courseId);
    }
    return course;
  }

  async publicCatalog() {
    return this.courseModel
      .find({ status: 'published' })
      .select('name description photo instructor level price')
      .sort({ createdAt: -1 })
      .limit(100);
  }

  async getMyAllCourses(userId: string) {
    const enrollments = await this.enrollmentModel.find({ userId });
    const courseIds = enrollments.map((item) => item.courseId);
    const [courses, progressList] = await Promise.all([
      this.courseModel
        .find({ _id: { $in: courseIds }, status: 'published' })
        .select('-__v -modules.lessons.quizzes.answer')
        .sort({ createdAt: -1 }),
      this.progressModel.find({ userId, courseId: { $in: courseIds } }),
    ]);

    const progressMap = new Map(
      progressList.map((progress) => [progress.courseId.toString(), progress]),
    );

    return courses.map((course) => {
      const progress = progressMap.get(course._id.toString()) ?? null;
      const progressData = this.withProgressPercentage(course, progress);

      return {
        ...course.toObject(),
        progress: progressData.progress,
        totalLessons: progressData.totalLessons,
        completedLessons: progressData.completedLessons,
        progressPercentage: progressData.percentage,
        nextLessonId: progressData.nextLessonId,
        currentModule: progressData.currentModule,
        remainingMinutes: progressData.remainingMinutes,
      };
    });
  }

  async learningOverview(userId: string) {
    const courses = await this.getMyAllCourses(userId);
    const summaries = courses.map((course) => ({
      courseId: course._id,
      name: course.name,
      instructor: course.instructor ?? null,
      level: course.level,
      status:
        course.progressPercentage === 100
          ? 'completed'
          : course.completedLessons > 0
            ? 'in_progress'
            : 'not_started',
      totalLessons: course.totalLessons,
      completedLessons: course.completedLessons,
      progressPercentage: course.progressPercentage,
      totalModules: course.modules.length,
      currentModule: course.currentModule,
      nextLessonId: course.nextLessonId,
      remainingMinutes: course.remainingMinutes,
    }));
    return {
      completedCourses: summaries.filter(
        (course) => course.status === 'completed',
      ).length,
      remainingLessons: summaries.reduce(
        (sum, course) => sum + course.totalLessons - course.completedLessons,
        0,
      ),
      currentCourse:
        summaries.find((course) => course.status === 'in_progress') ??
        summaries.find((course) => course.status === 'not_started') ??
        null,
      courses: summaries,
    };
  }

  async enrollCourse(userId: string, courseId: string) {
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    if (course.price > 0)
      throw new HttpException(
        'This is a paid course: pay first with POST /course/:courseId/checkout',
        409,
      );
    const enrolled = await this.enrollmentModel.findOne({ userId, courseId });
    if (enrolled) {
      throw new HttpException(
        'Already enrolled in this course',
        HttpStatus.CONFLICT,
      );
    }
    return this.enrollmentModel.create({ userId, courseId });
  }

  async getMyEnrollments(userId: string) {
    return this.enrollmentModel
      .find({ userId })
      .populate('courseId', 'name description photo instructor level status')
      .sort({ createdAt: -1 });
  }

  async getAllEnrollments() {
    return this.enrollmentModel
      .find()
      .populate('userId', 'firstName lastName email')
      .populate('courseId', 'name')
      .sort({ createdAt: -1 });
  }

  async updateCourse(
    courseId: string,
    dto: UpdateCourseDto,
    photoFile?: Express.Multer.File,
  ) {
    const updateData = { ...dto };
    if (photoFile) {
      const photo = await fileUpload.uploadToS3(photoFile);
      updateData.photo = photo.url;
    }
    const course = await this.courseModel.findByIdAndUpdate(
      courseId,
      { $set: updateData },
      { new: true, runValidators: true },
    );
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }
    return course;
  }

  async deleteCourse(courseId: string) {
    const issuedCertificate = await this.certificateModel.exists({ courseId });
    if (issuedCertificate) {
      throw new HttpException(
        'Course with issued certificates cannot be deleted',
        HttpStatus.CONFLICT,
      );
    }
    const course = await this.courseModel.findByIdAndDelete(courseId);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }
    await Promise.all([
      this.progressModel.deleteMany({ courseId }),
      this.submissionModel.deleteMany({ courseId }),
      this.enrollmentModel.deleteMany({ courseId }),
    ]);
    return course;
  }

  async addModule(courseId: string, addModuleDto: AddModuleDto) {
    const course = await this.courseModel.findById(courseId);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }

    const newModule = {
      _id: new Types.ObjectId(),
      ...addModuleDto,
      lessons: [],
    };

    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    modules.push(newModule);
    await course.save();
    return newModule;
  }

  async updateModule(courseId: string, moduleId: string, dto: UpdateModuleDto) {
    const course = await this.getCourseDocument(courseId);
    const module = this.findModule(course, moduleId);
    Object.assign(module, dto);
    await course.save();
    return module;
  }

  async deleteModule(courseId: string, moduleId: string) {
    const course = await this.getCourseDocument(courseId);
    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    const module = this.findModule(course, moduleId);
    const lessonIds = module.lessons.map((lesson) => lesson._id);
    modules.pull(module._id);
    await course.save();
    await Promise.all([
      this.progressModel.updateMany(
        { courseId },
        { $pull: { completedLessonIds: { $in: lessonIds } } },
      ),
      this.progressModel.updateMany(
        { courseId, currentLessonId: { $in: lessonIds } },
        { $unset: { currentLessonId: '' } },
      ),
      this.submissionModel.deleteMany({
        courseId,
        lessonId: { $in: lessonIds },
      }),
    ]);
    return module;
  }

  async addLesson(
    courseId: string,
    moduleId: string,
    addLessonDto: AddLessonDto,
    videoFile?: Express.Multer.File,
    resourceFile?: Express.Multer.File,
    thumbnailFile?: Express.Multer.File,
  ) {
    const course = await this.courseModel.findById(courseId);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }

    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    const mod = modules.find((m) => m._id.toString() === moduleId);
    if (!mod) {
      throw new HttpException('Module not found', HttpStatus.NOT_FOUND);
    }

    if (videoFile) {
      const videoUrl = await fileUpload.uploadToS3(videoFile);
      addLessonDto.video = videoUrl.url;
    }
    if (resourceFile) {
      const resourceUrl = await fileUpload.uploadToS3(resourceFile);
      addLessonDto.resource = resourceUrl.url;
    }
    if (thumbnailFile) {
      const thumbnailUrl = await fileUpload.uploadToS3(thumbnailFile);
      addLessonDto.thumbnail = thumbnailUrl.url;
    }

    const {
      videoUrl: _videoUrl,
      resources: _resources,
      ...rest
    } = addLessonDto;
    void _videoUrl;
    void _resources;
    const newLesson = {
      _id: new Types.ObjectId(),
      ...rest,
      ...resolveLessonContent(addLessonDto),
      quizzes: [],
    };

    const lessons =
      mod.lessons as unknown as Types.DocumentArray<LessonDocument>;
    lessons.push(newLesson);
    await course.save();
    return newLesson;
  }

  async updateLesson(
    courseId: string,
    lessonId: string,
    dto: UpdateLessonDto,
    videoFile?: Express.Multer.File,
    resourceFile?: Express.Multer.File,
    thumbnailFile?: Express.Multer.File,
  ) {
    const course = await this.getCourseDocument(courseId);
    const lesson = this.findLesson(course, lessonId);
    const { videoUrl: _videoUrl, resources: _resources, ...fields } = dto;
    void _videoUrl;
    void _resources;
    const updateData: Record<string, unknown> = {
      ...fields,
      ...resolveLessonContent(dto),
    };
    if (videoFile) {
      updateData.video = (await fileUpload.uploadToS3(videoFile)).url;
    }
    if (resourceFile) {
      updateData.resource = (await fileUpload.uploadToS3(resourceFile)).url;
    }
    if (thumbnailFile) {
      updateData.thumbnail = (await fileUpload.uploadToS3(thumbnailFile)).url;
    }
    Object.assign(lesson, updateData);
    await course.save();
    return lesson;
  }

  async deleteLesson(courseId: string, moduleId: string, lessonId: string) {
    const course = await this.getCourseDocument(courseId);
    const module = this.findModule(course, moduleId);
    const lessons =
      module.lessons as unknown as Types.DocumentArray<LessonDocument>;
    const lesson = lessons.find((item) => item._id.toString() === lessonId);
    if (!lesson) {
      throw new HttpException('Lesson not found', HttpStatus.NOT_FOUND);
    }
    lessons.pull(lesson._id);
    await course.save();
    await Promise.all([
      this.progressModel.updateMany(
        { courseId },
        { $pull: { completedLessonIds: lesson._id } },
      ),
      this.progressModel.updateMany(
        { courseId, currentLessonId: lesson._id },
        { $unset: { currentLessonId: '' } },
      ),
      this.submissionModel.deleteMany({ courseId, lessonId: lesson._id }),
    ]);
    return lesson;
  }

  async addQuiz(courseId: string, lessonId: string, addQuizDto: AddQuizDto) {
    const course = await this.courseModel.findById(courseId);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }

    let targetLesson: LessonDocument | undefined;
    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    for (const mod of modules) {
      const lessons =
        mod.lessons as unknown as Types.DocumentArray<LessonDocument>;
      const lesson = lessons.find((l) => l._id.toString() === lessonId);
      if (lesson) {
        targetLesson = lesson;
        break;
      }
    }

    if (!targetLesson) {
      throw new HttpException('Lesson not found', HttpStatus.NOT_FOUND);
    }
    if (
      addQuizDto.options.length < 2 ||
      !addQuizDto.options.includes(addQuizDto.answer)
    ) {
      throw new HttpException(
        'Provide at least two options including the correct answer',
        400,
      );
    }
    const newQuiz = {
      _id: new Types.ObjectId(),
      question: addQuizDto.question,
      options: addQuizDto.options,
      answer: addQuizDto.answer,
    };

    const quizzes =
      targetLesson.quizzes as unknown as Types.DocumentArray<QuizDocument>;
    quizzes.push(newQuiz);
    await course.save();
    return newQuiz;
  }

  async addQuizOption(
    courseId: string,
    quizId: string,
    addQuizOptionDto: AddQuizOptionDto,
  ) {
    const course = await this.courseModel.findById(courseId);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }

    let targetQuiz: QuizDocument | undefined;
    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    for (const mod of modules) {
      const lessons =
        mod.lessons as unknown as Types.DocumentArray<LessonDocument>;
      for (const lesson of lessons) {
        const quizzes =
          lesson.quizzes as unknown as Types.DocumentArray<QuizDocument>;
        const quiz = quizzes.find((q) => q._id.toString() === quizId);
        if (quiz) {
          targetQuiz = quiz;
          break;
        }
      }
      if (targetQuiz) break;
    }

    if (!targetQuiz) {
      throw new HttpException('Quiz not found', HttpStatus.NOT_FOUND);
    }

    targetQuiz.options.push(addQuizOptionDto.option);
    if (addQuizOptionDto.answer) {
      targetQuiz.answer = addQuizOptionDto.answer;
    }
    await course.save();
    return targetQuiz;
  }

  async markLessonComplete(userId: string, courseId: string, lessonId: string) {
    const course = await this.getCourseDocument(courseId);
    if (course.status !== 'published') {
      throw new HttpException('Course is not published', HttpStatus.FORBIDDEN);
    }
    await this.checkEnrollment(userId, courseId);
    const lesson = this.findLesson(course, lessonId);
    if (
      lesson.quizzes.length &&
      !(await this.attempts.exists({
        userId,
        courseId,
        lessonId,
        passed: true,
      }))
    ) {
      throw new HttpException(
        'Pass the lesson quiz before completing this lesson',
        400,
      );
    }
    const orderedLessonIds = course.modules.flatMap((module) =>
      module.lessons.map((lesson) => lesson._id.toString()),
    );
    const lessonIndex = orderedLessonIds.indexOf(lessonId);
    const existingProgress = await this.progressModel.findOne({
      userId,
      courseId,
    });
    const completedIds = new Set(
      (existingProgress?.completedLessonIds ?? []).map((id) => id.toString()),
    );
    const previousLessonsCompleted = orderedLessonIds
      .slice(0, lessonIndex)
      .every((id) => completedIds.has(id));
    if (!previousLessonsCompleted) {
      throw new HttpException(
        'Complete previous lessons first',
        HttpStatus.BAD_REQUEST,
      );
    }
    const progress = await this.progressModel.findOneAndUpdate(
      { userId, courseId },
      {
        $addToSet: { completedLessonIds: lessonId },
        $set: { currentLessonId: lessonId },
      },
      { new: true, upsert: true, runValidators: true },
    );
    const result = this.withProgressPercentage(course, progress);
    if (result.percentage === 100) {
      this.events.emit('course.completed', {
        userId,
        courseId,
        courseName: course.name,
        validityMonths: course.validityMonths ?? 0,
      });
    }
    return result;
  }

  async getMyProgress(userId: string, courseId: string) {
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    await this.checkEnrollment(userId, courseId);
    const progress = await this.progressModel.findOne({ userId, courseId });
    return this.withProgressPercentage(course, progress);
  }

  async submitAssignment(
    userId: string,
    courseId: string,
    lessonId: string,
    file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new HttpException(
        'Assignment file is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    await this.checkEnrollment(userId, courseId);
    const lesson = this.findLesson(course, lessonId);
    if (!lesson.assignmentTitle) {
      throw new HttpException('Assignment not found', HttpStatus.NOT_FOUND);
    }
    const uploaded = await fileUpload.uploadToS3(file);
    return this.submissionModel.findOneAndUpdate(
      { userId, courseId, lessonId },
      {
        $set: { file: uploaded.url, status: 'submitted' },
        $unset: { score: '', feedback: '', reviewedAt: '', reviewedBy: '' },
      },
      { new: true, upsert: true, runValidators: true },
    );
  }

  async assignmentSubmissions(courseId?: string) {
    if (courseId && !Types.ObjectId.isValid(courseId))
      throw new HttpException('Invalid course ID', 400);
    return this.submissionModel
      .find(courseId ? { courseId } : {})
      .populate('userId', 'firstName lastName email')
      .populate('courseId', 'name')
      .sort({ updatedAt: -1 })
      .limit(100);
  }

  async reviewAssignment(
    id: string,
    adminId: string,
    dto: ReviewAssignmentDto,
  ) {
    if (!Types.ObjectId.isValid(id))
      throw new HttpException('Invalid submission ID', 400);
    const submission = await this.submissionModel.findByIdAndUpdate(
      id,
      {
        $set: {
          score: dto.score,
          feedback: dto.feedback ?? '',
          reviewedBy: adminId,
          reviewedAt: new Date(),
          status: 'reviewed',
        },
      },
      { new: true, runValidators: true },
    );
    if (!submission)
      throw new HttpException('Assignment submission not found', 404);
    return submission;
  }

  async getMySubmissions(userId: string, courseId: string) {
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    await this.checkEnrollment(userId, courseId);
    return this.submissionModel.find({ userId, courseId });
  }

  async getLessonNote(userId: string, courseId: string, lessonId: string) {
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    await this.checkEnrollment(userId, courseId);
    this.findLesson(course, lessonId);

    const progress = await this.progressModel
      .findOne({ userId, courseId })
      .lean();
    const found = (progress?.lessonNotes ?? []).find(
      (n) => String(n.lessonId) === lessonId,
    );
    return {
      lessonId,
      note: found?.note ?? '',
      updatedAt: found?.updatedAt ?? null,
    };
  }

  async saveLessonNote(
    userId: string,
    courseId: string,
    lessonId: string,
    note: string,
  ) {
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    await this.checkEnrollment(userId, courseId);
    this.findLesson(course, lessonId);

    if (typeof note !== 'string') {
      throw new HttpException('Note must be a string', HttpStatus.BAD_REQUEST);
    }

    const updatedAt = new Date();
    const progress = await this.progressModel.findOneAndUpdate(
      { userId, courseId },
      { $setOnInsert: { userId, courseId, completedLessonIds: [] } },
      { new: true, upsert: true },
    );

    const existing = progress.lessonNotes.find(
      (n) => String(n.lessonId) === lessonId,
    );
    if (existing) {
      existing.note = note;
      existing.updatedAt = updatedAt;
    } else {
      progress.lessonNotes.push({
        lessonId: new Types.ObjectId(lessonId),
        note,
        updatedAt,
      });
    }
    await progress.save();

    return { lessonId, note, updatedAt };
  }

  async submitQuiz(
    userId: string,
    courseId: string,
    lessonId: string,
    dto: SubmitQuizDto,
  ) {
    const course = await this.getCourseDocument(courseId);
    this.ensurePublished(course);
    await this.checkEnrollment(userId, courseId);
    const lesson = this.findLesson(course, lessonId);
    if (!lesson.quizzes.length) throw new HttpException('Quiz not found', 404);
    const answers = new Map(
      dto.answers.map((item) => [item.quizId, item.answer]),
    );
    if (
      answers.size !== lesson.quizzes.length ||
      dto.answers.length !== answers.size ||
      lesson.quizzes.some((quiz) => !answers.has(String(quiz._id)))
    ) {
      throw new HttpException('Answer every quiz question exactly once', 400);
    }
    const marked = lesson.quizzes.map((quiz) => ({
      quizId: String(quiz._id),
      correct: answers.get(String(quiz._id)) === quiz.answer,
      answer: quiz.answer,
    }));
    const correctAnswers = marked.filter((item) => item.correct).length;
    const score = Math.round((correctAnswers / lesson.quizzes.length) * 100);
    const passed = score >= (await this.settings.get('quizPassThreshold'));
    const attempt = await this.attempts.create({
      userId,
      courseId,
      lessonId,
      score,
      passed,
      correctAnswers,
      totalQuestions: lesson.quizzes.length,
    });
    // Instant feedback: which answers were right. The correct option is only
    // revealed once the learner passes, so a failed attempt is not an answer key.
    return {
      ...attempt.toObject(),
      results: marked.map(({ quizId, correct, answer }) => ({
        quizId,
        correct,
        ...(passed ? { correctAnswer: answer } : {}),
      })),
    };
  }

  async getQuizAttempts(userId: string, courseId: string) {
    await this.checkEnrollment(userId, courseId);
    return this.attempts
      .find({ userId, courseId })
      .sort({ createdAt: -1 })
      .limit(100);
  }

  private async getCourseDocument(courseId: string) {
    const course = await this.courseModel.findById(courseId);
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }
    return course;
  }

  private findModule(course: CourseDocument, moduleId: string) {
    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    const module = modules.find((item) => item._id.toString() === moduleId);
    if (!module) {
      throw new HttpException('Module not found', HttpStatus.NOT_FOUND);
    }
    return module;
  }

  private ensurePublished(course: CourseDocument) {
    if (course.status !== 'published') {
      throw new HttpException('Course is not published', HttpStatus.FORBIDDEN);
    }
  }

  private async checkEnrollment(userId: string, courseId: string) {
    const enrollment = await this.enrollmentModel.findOne({ userId, courseId });
    if (!enrollment) {
      throw new HttpException(
        'Please enroll in this course first',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private findLesson(course: CourseDocument, lessonId: string) {
    const modules =
      course.modules as unknown as Types.DocumentArray<ModuleDocument>;
    for (const module of modules) {
      const lessons =
        module.lessons as unknown as Types.DocumentArray<LessonDocument>;
      const lesson = lessons.find((item) => item._id.toString() === lessonId);
      if (lesson) return lesson;
    }
    throw new HttpException('Lesson not found', HttpStatus.NOT_FOUND);
  }

  private withProgressPercentage(
    course: CourseDocument,
    progress: CourseProgressDocument | null,
  ) {
    const totalLessons = course.modules.reduce(
      (total, module) => total + module.lessons.length,
      0,
    );
    const courseLessonIds = new Set(
      course.modules.flatMap((module) =>
        module.lessons.map((lesson) => lesson._id.toString()),
      ),
    );
    const completedLessons = new Set(
      (progress?.completedLessonIds ?? [])
        .map((id) => id.toString())
        .filter((id) => courseLessonIds.has(id)),
    ).size;
    const done = new Set(
      (progress?.completedLessonIds ?? []).map((id) => String(id)),
    );
    const nextLesson = course.modules
      .flatMap((module) => module.lessons)
      .find((lesson) => !done.has(String(lesson._id)));
    const currentIndex = nextLesson
      ? course.modules.findIndex((module) =>
          module.lessons.some(
            (lesson) => String(lesson._id) === String(nextLesson._id),
          ),
        )
      : -1;
    return {
      nextLessonId: nextLesson?._id ?? null,
      currentModule:
        currentIndex >= 0
          ? {
              id: course.modules[currentIndex]._id,
              name: course.modules[currentIndex].name,
              number: currentIndex + 1,
            }
          : null,
      remainingMinutes: course.modules
        .flatMap((module) => module.lessons)
        .filter((lesson) => !done.has(String(lesson._id)))
        .reduce((sum, lesson) => sum + (lesson.durationMinutes ?? 0), 0),
      progress,
      totalLessons,
      completedLessons,
      percentage:
        totalLessons === 0
          ? 0
          : Math.round((completedLessons / totalLessons) * 100),
    };
  }
}
