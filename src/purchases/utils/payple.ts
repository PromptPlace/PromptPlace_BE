import axios from 'axios';
import { AppError } from '../../errors/AppError';

export type PayplePayType = 'card' | 'transfer';
export type PayplePayWork = 'PAY' | 'CERT';

export interface PaypleAuthResponse {
  result: string;
  result_msg: string;
  cst_id: string;
  custKey: string;
  AuthKey: string;
  PCD_PAY_HOST: string;
  PCD_PAY_URL: string;
  return_url: string;
}

export interface PaypleAuthResult {
  authKey: string;
  payHost: string;
  payUrl: string;
  returnUrl: string;
}

export async function requestPaypleAuth(
  payType: PayplePayType = 'card',
  payWork: PayplePayWork = 'PAY'
): Promise<PaypleAuthResult> {
  const { PAYPLE_CPAY_URL, PAYPLE_PAY_CST_ID, PAYPLE_PAY_CUST_KEY, PAYPLE_REFERER } = process.env;

  if (!PAYPLE_CPAY_URL || !PAYPLE_PAY_CST_ID || !PAYPLE_PAY_CUST_KEY) {
    throw new AppError('페이플 결제 환경변수가 설정되지 않았습니다.', 500, 'ServerConfig');
  }

  try {
    const { data } = await axios.post<PaypleAuthResponse>(
      `${PAYPLE_CPAY_URL}/php/auth.php`,
      {
        cst_id: PAYPLE_PAY_CST_ID,
        custKey: PAYPLE_PAY_CUST_KEY,
        PCD_PAY_TYPE: payType,
        PCD_PAY_WORK: payWork,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          ...(PAYPLE_REFERER ? { Referer: PAYPLE_REFERER } : {}),
        },
        timeout: 10_000,
      }
    );

    if (data.result !== 'success') {
      throw new AppError(`페이플 인증 실패: ${data.result_msg}`, 502, 'BadGateway');
    }

    return {
      authKey: data.AuthKey,
      payHost: data.PCD_PAY_HOST,
      payUrl: data.PCD_PAY_URL,
      returnUrl: data.return_url,
    };
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    if (axios.isAxiosError(err)) {
      const status = err.response?.status ?? 502;
      const msg = err.response?.data?.result_msg || err.message;
      console.error('[Payple Auth Error]', { status, msg });
      throw new AppError(`페이플 인증 요청 실패: ${msg}`, 502, 'BadGateway');
    }
    throw new AppError('페이플 인증 중 알 수 없는 오류 발생', 500, 'InternalServerError');
  }
}

export interface PayplePaymentResult {
  PCD_PAY_RST: 'success' | 'error' | 'close';
  PCD_PAY_WORK?: string;
  PCD_PAY_CODE: string;
  PCD_PAY_MSG: string;
  PCD_PAY_OID: string;
  PCD_PAY_TYPE: string;
  PCD_PAY_TOTAL: string | number;
  PCD_PAY_TIME?: string;
  PCD_PAY_GOODS?: string;
  PCD_PAYER_NO?: string;
  PCD_PAYER_NAME?: string;
  PCD_PAYER_EMAIL?: string;
  PCD_PAY_CARDNAME?: string;
  PCD_PAY_CARDNUM?: string;
  PCD_PAY_CARDQUOTA?: string;
  PCD_PAY_BANKNAME?: string;
  PCD_PAY_BANKNUM?: string;
  PCD_PAY_REQKEY?: string;
  PCD_AUTH_KEY?: string;
  PCD_PAY_HOST?: string;
  PCD_PAY_URL?: string;
  PCD_PAY_COFURL?: string;
  PCD_PAY_ISTAX?: string;
  PCD_PAY_TAXTOTAL?: string | number;
  PCD_PAY_CARDRECEIPT?: string;
  PCD_USER_DEFINE1?: string;
  PCD_USER_DEFINE2?: string;
}

export type PaypleVerifiedPayment = {
  payOid: string;
  reqKey: string;
  authKey: string;
  amount: number;
  payType: string;
  paidAt: Date;
  cardName?: string | null;
  cardNum?: string | null;
  cardQuota?: string | null;
  bankName?: string | null;
  bankNum?: string | null;
  cashReceiptUrl?: string | null;
  customData: PaymentOrderMetadata;
};

export type PaymentOrderMetadata = { prompt_id?: number; user_id?: number; agreed_at?: string };

// PCD_USER_DEFINE1은 페이플 폼의 <input value="...">로 이스케이프 없이 조립될 수 있어
// JSON의 따옴표에서 값이 잘린다. 따옴표가 없는 base64url로 인코딩해 그대로 왕복시킨다. (#551)
export function encodeOrderMetadata(metadata: PaymentOrderMetadata): string {
  return Buffer.from(JSON.stringify(metadata), 'utf8').toString('base64url');
}

// 배포 전에 생성된 주문은 평문 JSON이므로 함께 읽는다. 손상된 값은 빈 객체로 돌려준다.
export function decodeOrderMetadata(raw?: string): PaymentOrderMetadata {
  if (!raw) return {};
  try {
    const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// 주문서(PCD_USER_DEFINE1)에 실어 보낸 환불정책 동의 시각.
// 결제 완료 경로가 클라이언트 /complete와 웹훅 두 갈래라 양쪽이 같은 파서를 쓴다. (#533)
// 값이 손상됐으면 기록만 생략하고 결제 자체는 진행한다.
export function parseAgreedAt(raw?: string): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parsePaypleTime(t?: string): Date {
  if (!t) return new Date();
  const m = t.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return new Date(t);
  const [, y, mo, d, h, mi, s] = m;
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}+09:00`);
}

// CERT 인증 결과에 포함된 최종 승인 URL을 사용한다.
// URL은 요청 본문에서 오므로 payple.kr 도메인인지 반드시 확인한다 — 확인이 없으면
// 인증 없는 웹훅 엔드포인트를 통해 임의 호스트로 요청을 유도할 수 있다 (SSRF).
export function resolvePaypleConfirmUrl(result: PayplePaymentResult): string {
  const raw = result.PCD_PAY_COFURL ?? '';

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError('페이플 결제 검증에 필요한 키가 누락되었습니다.', 400, 'InvalidPaymentData');
  }

  const host = parsed.hostname;
  if (parsed.protocol !== 'https:' || (host !== 'payple.kr' && !host.endsWith('.payple.kr'))) {
    throw new AppError('페이플 결제 검증 요청 대상이 올바르지 않습니다.', 400, 'InvalidPaymentData');
  }

  return parsed.toString();
}

export async function verifyPayplePayment(
  result: PayplePaymentResult,
  expected: { amount: number }
): Promise<PaypleVerifiedPayment> {
  const { PAYPLE_PAY_CST_ID, PAYPLE_PAY_CUST_KEY, PAYPLE_REFERER } = process.env;

  if (!PAYPLE_PAY_CST_ID || !PAYPLE_PAY_CUST_KEY) {
    throw new AppError('페이플 결제 환경변수가 설정되지 않았습니다.', 500, 'ServerConfig');
  }

  if (result.PCD_PAY_RST !== 'success') {
    throw new AppError(
      `결제가 완료되지 않았습니다. (${result.PCD_PAY_CODE}: ${result.PCD_PAY_MSG})`,
      400,
      'PaymentNotPaid'
    );
  }

  if (result.PCD_PAY_WORK !== 'CERT' || !result.PCD_PAY_OID) {
    throw new AppError('페이플 결제 인증 결과가 올바르지 않습니다.', 400, 'InvalidPaymentData');
  }

  const reqKey = result.PCD_PAY_REQKEY;
  const authKey = result.PCD_AUTH_KEY;

  if (!reqKey || !authKey) {
    throw new AppError('페이플 결제 검증에 필요한 키가 누락되었습니다.', 400, 'InvalidPaymentData');
  }

  const confirmUrl = resolvePaypleConfirmUrl(result);

  let verified: PayplePaymentResult;
  try {
    const { data } = await axios.post<PayplePaymentResult>(
      confirmUrl,
      {
        PCD_CST_ID: PAYPLE_PAY_CST_ID,
        PCD_CUST_KEY: PAYPLE_PAY_CUST_KEY,
        PCD_AUTH_KEY: authKey,
        PCD_PAY_REQKEY: reqKey,
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-cache',
          ...(PAYPLE_REFERER ? { Referer: PAYPLE_REFERER } : {}),
        },
        timeout: 10_000,
      }
    );
    verified = data;
  } catch (err: any) {
    if (axios.isAxiosError(err)) {
      const status = err.response?.status ?? 502;
      const msg = err.response?.data?.PCD_PAY_MSG || err.message;
      console.error('[Payple Verify Error]', { status, msg });
      throw new AppError(`페이플 검증 실패: ${msg}`, 502, 'BadGateway');
    }
    throw new AppError('결제 검증 중 알 수 없는 오류 발생', 500, 'InternalServerError');
  }

  if (verified.PCD_PAY_RST !== 'success') {
    throw new AppError(
      `페이플 재검증 실패 (${verified.PCD_PAY_CODE}: ${verified.PCD_PAY_MSG})`,
      400,
      'PaymentNotPaid'
    );
  }

  if (verified.PCD_PAY_OID !== result.PCD_PAY_OID ||
      verified.PCD_PAY_REQKEY !== reqKey ||
      verified.PCD_PAY_TYPE !== result.PCD_PAY_TYPE) {
    throw new AppError('페이플 승인 결과가 요청과 일치하지 않습니다.', 502, 'InvalidPaymentData');
  }

  const verifiedAmount = Number(verified.PCD_PAY_TOTAL);
  if (!Number.isSafeInteger(verifiedAmount) || verifiedAmount <= 0) {
    throw new AppError('페이플 결제 금액 파싱 실패', 502, 'BadGateway');
  }
  if (expected.amount !== -1 && verifiedAmount !== expected.amount) {
    throw new AppError('결제 금액 검증 실패 (위변조 의심)', 400, 'PaymentAmountMismatch');
  }

  const customData = decodeOrderMetadata(verified.PCD_USER_DEFINE1);
  const requestedData = decodeOrderMetadata(result.PCD_USER_DEFINE1);

  if (!Number.isSafeInteger(Number(customData.prompt_id)) ||
      !Number.isSafeInteger(Number(customData.user_id)) ||
      Number(customData.prompt_id) <= 0 || Number(customData.user_id) <= 0) {
    throw new AppError('페이플 승인 결과에 주문 정보가 없습니다.', 502, 'InvalidPaymentData');
  }
  if (Number(customData.prompt_id) !== Number(requestedData.prompt_id) ||
      Number(customData.user_id) !== Number(requestedData.user_id)) {
    throw new AppError('페이플 승인 결과의 주문 정보가 요청과 일치하지 않습니다.', 502, 'InvalidPaymentData');
  }

  return {
    payOid: verified.PCD_PAY_OID,
    reqKey,
    authKey,
    amount: verifiedAmount,
    payType: verified.PCD_PAY_TYPE,
    paidAt: parsePaypleTime(verified.PCD_PAY_TIME),
    cardName: verified.PCD_PAY_CARDNAME ?? null,
    cardNum: verified.PCD_PAY_CARDNUM ?? null,
    cardQuota: verified.PCD_PAY_CARDQUOTA ?? null,
    bankName: verified.PCD_PAY_BANKNAME ?? null,
    bankNum: verified.PCD_PAY_BANKNUM ?? null,
    cashReceiptUrl: verified.PCD_PAY_CARDRECEIPT ?? null,
    customData,
  };
}
