import { expect, it } from "vitest";
import { decimalCents, parseWeChatBill } from "@/server/payments/wechat/bill-format";

it("parses exact signed and large decimal amounts and rejects rounding, exponents, and a changed summary", () => {
  expect(decimalCents("99999999999999.99")).toBe(BigInt("9999999999999999"));
  expect(decimalCents("-0.01")).toBe(BigInt(-1));
  for (const value of ["0.001", "2e10", "NaN", "1,200.01"]) expect(() => decimalCents(value)).toThrow();
  const empty = "交易时间,商户号,微信订单号,交易状态,货币种类\n总交易单数\n`0";
  expect(parseWeChatBill(empty, "TRADE", "1900000000")).toEqual([]);
  expect(() => parseWeChatBill(empty.replace("`0", "`1"), "TRADE", "1900000000")).toThrow();
});

it("parses fund flow direction and totals without retaining account balances or operator IDs", () => {
  const raw = [
    "记账时间,微信支付业务单号,资金流水单号,业务名称,业务类型,收支类型,收支金额(元),账户结余(元),资金变更提交申请人,备注,业务凭证号",
    "`2026-02-01 01:00:00,`430000123,`BANK-001,`交易,`扣除交易手续费,`支出,`0.10,`123.45,`SENSITIVE-OP,`SENSITIVE-NOTE,`TRADE-001",
    "资金流水总笔数,收入笔数,收入金额,支出笔数,支出金额",
    "`1,`0,`0.00,`1,`0.10",
  ].join("\n");
  expect(parseWeChatBill(raw, "FEES", "1900000000")).toEqual([{
    line: 1, kind: "FEE", channelRef: "BANK-001", originalRef: "430000123", merchantRef: "TRADE-001",
    occurredAt: new Date("2026-01-31T17:00:00Z"), totalCents: BigInt(-10), currencyCode: "CNY", state: "支出",
  }]);
});
