import type { Role } from "@prisma/client";
import { db } from "@/lib/db";
import { canManageCatalog, canReadAdmin } from "@/lib/auth/permissions";
import { HttpError } from "@/lib/http";
import { workLabels, type Work } from "@/lib/operations";
import { canViewPayments } from "@/server/payments/config";
import {
  awaitingQuotePayment, dataScope, dueQuote, lateDelivery, newDemand, openSupport, paymentIssues, pendingDelivery,
  pendingPayment, pendingProcurement, prepareQuote, procurementReview, refundApproval, refundVerification, scopeDemand,
  scopeEvent, scopeOrder, scopePayment, scopeProcurement, scopeQuote, scopeRefund, scopeSupport, unknownProcurement, type OpsQuery,
} from "./filters";
import { supplyFilters, supplyModes } from "./supply";

export async function operationsDashboard(role: Role, query: OpsQuery, now = new Date()) {
  if (!canReadAdmin(role)) throw new HttpError(403, "无权查看运营工作台。");
  const scope = dataScope({ scope: query.scope === "DEMO" ? "DEMO" : "LIVE" });
  const ops = canManageCatalog(role);
  const finance = canViewPayments(role);
  return db.$transaction(async (tx) => {
    const order = scopeOrder(scope);
    const procurement = scopeProcurement(scope);
    const demands = scopeDemand(scope);
    const refunds = scopeRefund(scope);
    const supply = ops ? await supplyFilters(tx, scope, now, 7) : null;
    const cards: { href: string; label: string; count: number; urgent: boolean }[] = [];
    const add = async (path: string, work: Work, count: Promise<number>, urgent = false, extra: Record<string, string> = {}) => {
      const href = `${path}?${new URLSearchParams({ scope, work, ...extra })}`;
      cards.push({ href, label: workLabels[work], count: await count, urgent });
    };
    if (finance) await add("/admin/payments", "paymentIssues",
      tx.paymentEvent.count({ where: { AND: [scopeEvent(scope), paymentIssues] } }), true, { view: "exceptions" });
    await add("/admin/procurement", "unknownProcurement", tx.procurement.count({ where: { AND: [procurement, unknownProcurement] } }), true);
    if (ops) await add("/admin/deliveries", "lateDelivery", tx.order.count({ where: { AND: [order, lateDelivery(now)] } }), true);
    await add("/admin/procurement", "procurementReview", tx.procurement.count({ where: { AND: [procurement, procurementReview] } }), true);
    if (finance) {
      await add("/admin/refunds", "refundApproval", tx.refund.count({ where: { AND: [refunds, refundApproval] } }));
      await add("/admin/refunds", "refundVerification", tx.refund.count({ where: { AND: [refunds, refundVerification] } }));
      await add("/admin/payments", "pendingPayment", tx.payment.count({ where: { AND: [scopePayment(scope), pendingPayment] } }), false, { view: "attempts" });
    }
    if (ops) {
      await add("/admin/demands", "newDemand", tx.guideDemand.count({ where: { AND: [demands, newDemand] } }));
      await add("/admin/demands", "prepareQuote", tx.guideDemand.count({ where: { AND: [demands, prepareQuote] } }));
      await add("/admin/quotes", "dueQuote", tx.quoteVersion.count({ where: { AND: [scopeQuote(scope), dueQuote(now)] } }));
    }
    await add("/admin/orders", "awaitingQuotePayment", tx.order.count({ where: { AND: [order, awaitingQuotePayment(now)] } }));
    await add("/admin/procurement", "pendingProcurement", tx.procurement.count({ where: { AND: [procurement, pendingProcurement] } }));
    if (ops) await add("/admin/deliveries", "pendingDelivery", tx.order.count({ where: { AND: [order, pendingDelivery] } }));
    await add("/admin/support", "openSupport", tx.supportTicket.count({ where: { AND: [scopeSupport(scope), openSupport,
      role === "FINANCE" ? { kind: "REFUND" } : {}] } }));
    if (supply) {
      for (const mode of ["due", "expired", "review"] as const) cards.push({
        href: `/admin/supply?scope=${scope}&state=${mode}&days=7`, label: `${supplyModes[mode]}供货`,
        count: await tx.supplierOffer.count({ where: supply[mode] }), urgent: false,
      });
    }
    return { cards, scope };
  }, { isolationLevel: "RepeatableRead" });
}
