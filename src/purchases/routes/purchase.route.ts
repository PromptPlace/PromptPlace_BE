import { Router } from 'express';
import { authenticateJwt } from '../../config/passport';
import { PurchaseRequestController } from '../controller/purchase.request.controller';
import { PurchaseHistoryController } from '../controller/purchase.controller';
import { PurchaseCompleteController } from '../controller/purchase.complete.controller';
import { PurchaseResultController } from '../controller/purchase.result.controller';

const router = Router();

/**
 * @swagger
 * tags:
 *   - name: Purchase
 *     description: 결제/구매 관련 API
 */

/**
 * @swagger
 * /api/prompts/purchases/requests:
 *   post:
 *     summary: 결제 요청 생성 (페이플 인증 + 주문서 발행)
 *     description: 페이플 파트너 인증을 수행하고 프론트의 PaypleCpayAuthCheck 호출에 필요한 PCD_* 필드 묶음을 반환합니다.
 *     tags: [Purchase]
 *     security:
 *       - jwt: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - prompt_id
 *               - refund_policy_agreed
 *             properties:
 *               prompt_id:
 *                 type: integer
 *                 example: 12
 *               pay_type:
 *                 type: string
 *                 enum: [card, transfer]
 *                 default: card
 *                 description: 결제 수단 (card=카드, transfer=계좌이체)
 *               refund_policy_agreed:
 *                 type: boolean
 *                 example: true
 *                 description: |
 *                   환불정책 동의 체크박스. 결제 화면에 아래 문구와 함께 노출해야 하며,
 *                   true가 아니면 400 `RefundPolicyNotAgreed`로 주문서가 생성되지 않습니다.
 *
 *                   "디지털콘텐츠 특성상 열람(제공 개시) 후에는 단순 변심 환불이 불가합니다"
 *     responses:
 *       200:
 *         description: 주문서 생성 성공 (페이플 일반결제 연동 데이터 반환)
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: "주문서가 생성되었습니다." }
 *                 statusCode: { type: integer, example: 200 }
 *                 PCD_CST_ID: { type: string, description: "페이플 가맹점 ID" }
 *                 PCD_CUST_KEY: { type: string, description: "페이플 가맹점 Key" }
 *                 PCD_AUTH_KEY: { type: string, description: "페이플 인증 토큰" }
 *                 PCD_PAY_TYPE: { type: string, enum: [card, transfer] }
 *                 PCD_PAY_WORK: { type: string, enum: [CERT] }
 *                 PCD_PAY_HOST: { type: string, description: "페이플 결제 호스트 (재검증 시 사용)" }
 *                 PCD_PAY_URL: { type: string, description: "페이플 결제 URL (재검증 시 사용)" }
 *                 PCD_PAY_OID: { type: string, description: "서버 생성 주문 번호" }
 *                 PCD_PAY_GOODS: { type: string, description: "주문명 (프롬프트 제목)" }
 *                 PCD_PAY_TOTAL: { type: number, description: "결제 금액 (서버 검증 기준)" }
 *                 PCD_USER_DEFINE1:
 *                   type: string
 *                   description: '검증/웹훅용 메타 (base64url로 인코딩한 JSON, prompt_id/user_id 포함). 프론트는 값을 변형하지 않고 결제창에 그대로 전달합니다.'
 *                   example: 'eyJwcm9tcHRfaWQiOjEyLCJ1c2VyX2lkIjo1fQ'
 */
router.post('/requests', authenticateJwt, PurchaseRequestController.requestPurchase);

/**
 * @swagger
 * /api/prompts/purchases/results/{orderId}:
 *   get:
 *     summary: 주문번호로 결제 결과 조회
 *     description: 로그인한 사용자의 주문번호(PCD_PAY_OID)에 해당하는 서버 저장 결제 결과를 조회합니다. 다른 사용자의 주문과 존재하지 않는 주문은 동일하게 404를 반환합니다.
 *     tags: [Purchase]
 *     security:
 *       - jwt: []
 *     parameters:
 *       - in: path
 *         name: orderId
 *         required: true
 *         schema:
 *           type: string
 *           maxLength: 64
 *           pattern: '^[A-Za-z0-9._-]+$'
 *         description: 결제 요청 시 발급된 PCD_PAY_OID
 *         example: pay-550e8400-e29b-41d4-a716-446655440000
 *     responses:
 *       200:
 *         description: 결제 결과 조회 성공
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string, example: "결제 결과 조회 성공" }
 *                 statusCode: { type: integer, example: 200 }
 *                 order_id: { type: string, description: "페이플 주문번호(PCD_PAY_OID)" }
 *                 status: { type: string, enum: [Pending, Succeed, Failed, Refunded] }
 *                 purchase_id: { type: integer }
 *                 prompt_id: { type: integer }
 *                 amount: { type: integer }
 *                 created_at: { type: string, format: date-time }
 *       400:
 *         description: 주문번호 형식 오류
 *       401:
 *         description: 인증 필요
 *       404:
 *         description: 로그인 사용자의 결제 결과를 찾을 수 없음
 */
router.get('/results/:orderId', authenticateJwt, PurchaseResultController.getResult);

/**
 * @swagger
 * /api/prompts/purchases:
 *   get:
 *     summary: 결제 내역 조회
 *     description: 인증된 사용자의 결제 내역을 최신순으로 조회합니다.
 *     tags: [Purchase]
 *     security:
 *       - jwt: []
 *     responses:
 *       200:
 *         description: 조회 성공
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 purchases:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       prompt_id:
 *                         type: integer
 *                       title:
 *                         type: string
 *                       price:
 *                         type: integer
 *                       seller_nickname:
 *                         type: string
 *                       purchased_at:
 *                         type: string
 *                         format: date-time
 *                       status:
 *                         type: string
 *                         enum: [Succeed, Refunded]
 *                         description: 결제 상태. 환불 시 Refunded
 *                       refunded_at:
 *                         type: string
 *                         format: date-time
 *                         nullable: true
 *                         description: 환불 시각. status가 Refunded일 때만 존재
 *                 statusCode:
 *                   type: integer
 */
router.get('/', authenticateJwt, PurchaseHistoryController.list);

/**
 * @swagger
 * /api/prompts/purchases/complete:
 *   post:
 *     summary: 결제 완료 처리 (페이플 검증 및 저장)
 *     description: 페이플 인증 결과의 PCD_* 객체를 전달하면 서버가 PCD_PAY_REQKEY로 결제를 승인하고 구매를 확정합니다.
 *     tags: [Purchase]
 *     security:
 *       - jwt: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - PCD_PAY_RST
 *               - PCD_PAY_OID
 *               - PCD_PAY_WORK
 *               - PCD_PAY_REQKEY
 *               - PCD_AUTH_KEY
 *               - PCD_PAY_COFURL
 *               - PCD_USER_DEFINE1
 *             properties:
 *               PCD_PAY_RST: { type: string, enum: [success, error, close] }
 *               PCD_PAY_CODE: { type: string }
 *               PCD_PAY_MSG: { type: string }
 *               PCD_PAY_OID: { type: string, description: "주문 번호 (요청 시 발급된 값)" }
 *               PCD_PAY_WORK: { type: string, enum: [CERT] }
 *               PCD_PAY_REQKEY: { type: string, description: "페이플 재검증 키" }
 *               PCD_AUTH_KEY: { type: string, description: "페이플 인증 토큰" }
 *               PCD_PAY_HOST: { type: string }
 *               PCD_PAY_URL: { type: string }
 *               PCD_PAY_COFURL: { type: string, description: "페이플 인증 결과의 최종 승인 URL" }
 *               PCD_PAY_TOTAL: { type: number }
 *               PCD_PAY_TYPE: { type: string }
 *               PCD_USER_DEFINE1: { type: string }
 *     responses:
 *       200:
 *         description: 결제 성공 및 저장 완료
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string }
 *                 status: { type: string, enum: [Succeed, Failed, Pending, Refunded] }
 *                 purchase_id: { type: integer }
 *                 statusCode: { type: integer }
 */
router.post('/complete', authenticateJwt, PurchaseCompleteController.completePurchase);

export default router;
