import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import {
  decodeOrderMetadata,
  encodeOrderMetadata,
  resolvePaypleConfirmUrl,
  verifyPayplePayment,
  PayplePaymentResult,
} from '../src/purchases/utils/payple';

const orderMetadata = encodeOrderMetadata({ prompt_id: 10, user_id: 20 });

const callback: PayplePaymentResult = {
  PCD_PAY_RST: 'success',
  PCD_PAY_WORK: 'CERT',
  PCD_PAY_CODE: '0000',
  PCD_PAY_MSG: '인증완료',
  PCD_PAY_OID: 'pay-test',
  PCD_PAY_TYPE: 'card',
  PCD_PAY_TOTAL: '1000',
  PCD_PAY_REQKEY: 'request-key',
  PCD_AUTH_KEY: 'auth-key',
  PCD_USER_DEFINE1: orderMetadata,
  PCD_PAY_COFURL: 'https://demo-api-v2.payple.kr/api/v1/payments/cards/approval/confirm',
};

test('CERT 승인 URL은 Payple HTTPS 호스트만 허용한다', () => {
  assert.equal(resolvePaypleConfirmUrl(callback), callback.PCD_PAY_COFURL);
  assert.throws(() => resolvePaypleConfirmUrl({ ...callback, PCD_PAY_COFURL: 'https://example.com/confirm' }));
});

test('주문 메타데이터는 HTML 폼에서 깨지는 문자 없이 왕복한다', () => {
  const metadata = { prompt_id: 10, user_id: 20, agreed_at: '2026-11-07T00:00:00.000Z' };
  const encoded = encodeOrderMetadata(metadata);

  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeOrderMetadata(encoded), metadata);
});

test('배포 전에 생성된 평문 JSON 주문도 읽는다', () => {
  assert.deepEqual(
    decodeOrderMetadata(JSON.stringify({ prompt_id: 10, user_id: 20 })),
    { prompt_id: 10, user_id: 20 },
  );
});

test('손상된 주문 메타데이터는 빈 객체로 처리한다', () => {
  for (const raw of [undefined, '', '{', '!!!', encodeOrderMetadata([] as never), 'bnVsbA']) {
    assert.deepEqual(decodeOrderMetadata(raw), {});
  }
});

test('승인 응답의 주문 정보가 잘려 있으면 결제를 확정하지 않는다', async () => {
  process.env.PAYPLE_PAY_CST_ID = 'merchant';
  process.env.PAYPLE_PAY_CUST_KEY = 'secret';
  const originalPost = axios.post;
  try {
    axios.post = (async () => ({ data: { ...callback, PCD_USER_DEFINE1: '{' } })) as unknown as typeof axios.post;
    await assert.rejects(verifyPayplePayment(callback, { amount: 1000 }), /주문 정보가 없습니다/);
  } finally {
    axios.post = originalPost;
  }
});

test('승인 응답과 인증 결과가 일치할 때만 결제를 확정한다', async () => {
  process.env.PAYPLE_PAY_CST_ID = 'merchant';
  process.env.PAYPLE_PAY_CUST_KEY = 'secret';
  const originalPost = axios.post;
  const approval: PayplePaymentResult = {
    ...callback,
    PCD_PAY_MSG: '카드결제완료',
    PCD_USER_DEFINE1: orderMetadata,
  };
  try {
    axios.post = (async (_url: string, body: any) => {
      assert.equal(body.PCD_PAY_REQKEY, 'request-key');
      return { data: approval };
    }) as typeof axios.post;
    const paid = await verifyPayplePayment(callback, { amount: 1000 });
    assert.equal(paid.payOid, 'pay-test');
    assert.equal(paid.customData.user_id, 20);

    approval.PCD_PAY_OID = 'other-order';
    await assert.rejects(verifyPayplePayment(callback, { amount: 1000 }));
    approval.PCD_PAY_OID = 'pay-test';
    approval.PCD_PAY_TOTAL = '2000';
    await assert.rejects(verifyPayplePayment(callback, { amount: 1000 }));
  } finally {
    axios.post = originalPost;
  }
});
