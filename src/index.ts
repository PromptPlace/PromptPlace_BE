import express, { ErrorRequestHandler } from "express";
import http from "http";
import { Server } from "socket.io"
import { responseHandler } from "./middlewares/responseHandler";
import { errorHandler } from "./middlewares/errorHandler";
import { visitorTracker } from "./middlewares/visitorTracker";
import "reflect-metadata";
import passport from "./config/passport";
import redisClient from "./config/redis";
import swaggerUi from "swagger-ui-express";
import swaggerJsdoc from "swagger-jsdoc";
import { swaggerOptions } from "./docs/swagger/options";
import session from "express-session";
import cors from "cors";
import authRouter from "./auth/routes/auth.route"; // auth 라우터 경로 수정
import membersRouter from "./members/routes/member.route"; // members 라우터 import
import promptRoutes from "./prompts/routes/prompt.route"; // 프롬프트 관련 라우터
import ReviewRouter from "./reviews/routes/review.route";
import purchaseRouter from "./purchases/routes/purchase.route";
import refundRouter from "./refunds/routes/refund.route";
import adminRefundRouter from "./refunds/routes/admin-refund.route";
import payoutWebhookRouter from "./settlements/routes/payout-webhook.route";
import purchaseWebhookRouter from "./purchases/routes/purchase.webhook.route";
import settlementRouter from "./settlements/routes/settlement.route";
import withdrawalRouter from "./withdrawals/routes/withdrawal.route";
import promptDownloadRouter from "./prompts/routes/prompt.download.route";
import promptLikeRouter from "./prompts/routes/prompt.like.route";
import tipRouter from "./tips/routes/tip.route"; // 팁 라우터 import
import inquiryRouter from "./inquiries/routes/inquiry.route";
import reportRouter from "./reports/routes/report.route"; // 신고 라우터 import
import announcementRouter from "./announcements/routes/announcement.route"; // 공지사항 라우터 import
import notificationRouter from "./notifications/routes/notification.route"; // 알림 라우터 import
import "./notifications/listeners/notification.listener"; // 알림 리스터 import
import "./purchases/listeners/purchase.mail.listener"; // 결제 완료 메일 리스너
import messageRouter from "./messages/routes/message.route";
import adminPromptRouter from "./prompts/routes/admin-prompt.route";
import adminMemberRouter from "./members/routes/admin-member.route";
import adminSellerRouter from "./settlements/routes/admin-seller.route";
import adminStatsRouter from "./stats/routes/admin-stats.route";
import signupRouter from "./signup/routes/signup.route"
import signinRouter from "./signin/routes/signin.route";
import passwordRouter from "./password/routes/password.route";
import chatRouter from "./chat/routes/chat.route";
import { initSocket } from "./socket/server";
import { startPromptStatSnapshotJob } from "./stats/jobs/prompt-stat-snapshot.job";
import { startSettlementSyncJob } from "./settlements/jobs/settlement-sync.job";
import { startSettlementPayoutJob } from "./settlements/jobs/settlement-payout.job";
import morgan = require('morgan');
const PORT = 3000;
const app = express();

// 앱 컨테이너 앞의 Caddy/ALB 사설망 hop만 신뢰해 req.ip를 원본 IP로 복원한다.
app.set('trust proxy', ['loopback', 'linklocal', 'uniquelocal']);

// Express 앱을 http 서버로 감싸기
const server = http.createServer(app); 

initSocket(server)
startPromptStatSnapshotJob();
startSettlementSyncJob();
startSettlementPayoutJob();
// 1. 응답 핸들러(json 파서보다 위에)
app.use(responseHandler);
app.use((req, res, next) => {
    console.log(`[INCOMING REQUEST]: ${req.method} ${req.originalUrl}`);
    next();
});
// 2. express 기본 설정들
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 정적 파일 서빙 설정 추가 (uploads 폴더)
app.use("/uploads", express.static("uploads"));

// CORS 설정
const allowedOrigins = [
  "https://floop.kr",
  "https://www.floop.kr",
  "https://www.promptplace.kr",
  "http://localhost:5173",
  "https://promptplace-develop.vercel.app",
  "http://52.79.208.145:3000",
  "http://52.79.208.145",
  "http://localhost:3000",
];

app.use(
  cors({
    origin: function (origin, callback) {
      // ponytail: 미허용 origin 은 throw(=500) 대신 false — CORS 헤더만 빼고 요청은 통과시킨다.
      // 브라우저는 여전히 응답을 읽지 못하므로 보호 수준은 같고, 페이플 결제창(cpay.payple.kr)이
      // PCD_RST_URL 로 보내는 폼 POST 리다이렉트 같은 서드파티 네비게이션이 500 으로 죽지 않는다.
      // origin 이 undefined 일 수 있으므로(서버-투-서버 호출) 그대로 허용.
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    credentials: true,
  })
);

// Session 설정 (OAuth용)
app.use(
  session({
    secret: process.env.SESSION_SECRET || "your-secret-key",
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production",
      maxAge: 24 * 60 * 60 * 1000, // 24시간
    },
  })
);

app.use(passport.initialize());
app.use(passport.session());
app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(swaggerJsdoc(swaggerOptions))
);

// 방문자 추적 미들웨어 (응답 종료 시 HyperLogLog에 visitor_id 누적)
app.use(visitorTracker);

// 3. 모든 라우터들

// 로그인 라우터
app.use("/api/auth/signin", signinRouter);

// 회원가입 라우터
app.use("/api/auth/signup", signupRouter);

// 비밀번호 찾기 라우터
app.use("/api/auth/password", passwordRouter);

// 인증 라우터
app.use("/api/auth", authRouter); // /api 접두사 추가

// 회원 라우터
app.use("/api/members", membersRouter);

// 리뷰 라우터
app.use("/api/reviews", ReviewRouter);

// 프롬프트 관련 라우터
// 프롬프트 검색 API
app.use("/api/prompts", promptRoutes);

// 페이플 PCD_RST_URL 서버 콜백 (urlencoded/json 자체 파싱)
app.use("/api/prompts/purchases", purchaseWebhookRouter);

// 프롬프트 결제 라우터 — purchaseRouter가 동적 :id 라우트를 추후 추가해도
// refundRouter 경로(:purchaseId/refund, :purchaseId/refund-eligibility)와
// 충돌하지 않도록 refundRouter는 purchaseRouter 뒤에 마운트.
app.use(
  "/api/prompts/purchases",
  express.text({ type: "text/plain" }),
  (req, _res, next) => {
    if (typeof req.body === "string") {
      try {
        req.body = JSON.parse(req.body);
      } catch {}
    }
    next();
  },
  purchaseRouter
);
app.use("/api/prompts/purchases", refundRouter);

// 채팅 라우터
app.use("/api/chat", chatRouter);

// 프롬프트 다운로드 라우터
app.use("/api/prompts", promptDownloadRouter);

// 프롬프트 찜 라우터
app.use("/api/prompts", promptLikeRouter);

// admin
app.use("/api/admin/prompts", adminPromptRouter);
app.use("/api/admin/sellers", adminSellerRouter);
app.use("/api/admin/stats", adminStatsRouter);
app.use("/api/admin/refunds", adminRefundRouter);
// adminMemberRouter는 /api/admin 전체를 받으므로 하위 경로 라우터보다 뒤에 마운트.
app.use("/api/admin", adminMemberRouter);

// 팁 라우터
app.use("/api/tips", tipRouter);

// 정산 라우터
app.use("/api/settlements", settlementRouter);
app.use("/api/settlements", withdrawalRouter);
app.use("/api/payouts", payoutWebhookRouter);

//공지사항 라우터
app.use("/api/announcements", announcementRouter);

// 문의 라우터
app.use("/api/inquiries", inquiryRouter);

app.use("/api/reports", reportRouter);
// 알림 라우터
app.use("/api/notifications", notificationRouter);

// 메시지 라우터
app.use("/api/messages", messageRouter);

// 예시 라우터
app.get("/", (req, res) => {
  res.success({ message: "Hello World" });
});

// 예외 테스트
app.get("/error", () => {
  throw new Error("테스트 오류입니다.");
});

// 4. 마지막 에러 핸들러
app.use(errorHandler as ErrorRequestHandler);

// 도커 헬스체크 라우터
app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// ponytail: Upstash free 유휴 자동 삭제 방지용. 외부 cron 이 주기적으로 호출.
app.get('/health/redis', async (_req, res) => {
  try {
    const pong = await Promise.race([
      redisClient.ping(),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), 2000),
      ),
    ]);
    res.status(200).send(pong);
  } catch {
    res.status(503).send('REDIS_UNAVAILABLE');
  }
});

app.use(morgan('dev')); // 사용자 요청 로그 출력

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});
