// Read-only view of the Priority entities the factory system mirrors (A-04, AC4.1).
// Money is integer agorot, before VAT. Dates are ISO strings as an ERP API would return them.

export interface PCustomer { custId: string; name: string; phone: string | null; city: string | null }
export interface PItem { partName: string; description: string; uom: string; type: string }
export interface POrderLine { lineNo: number; partName: string; qty: number; shippedQty: number; invoicedQty: number; ral: string | null }
export interface POrder { orderId: string; custId: string; quoteRef: string | null; status: string; orderedAt: string; dueAt: string | null; total: number; lines: POrderLine[] }
export interface PWorkOrder {
  woId: string; orderId: string; partName: string; plannedQty: number; producedQty: number; goodQty: number;
  status: string; ral: string | null; station: string | null; plannedStart: string | null; plannedEnd: string | null;
}
export interface PShipment { deliveryId: string; orderId: string; shippedQty: number; status: string; shippedAt: string | null }
export interface PInvoice { invoiceId: string; orderId: string; invoicedQty: number; total: number; issuedAt: string }
export interface PQuoteLine { partName: string; qty: number; sqm: number; ral: string | null; net: number }
// vat: the VAT amount on the document in agorot, read so a link is verified on customer, net and tax (LOCAL-11).
export interface PQuote { quoteId: string; custId: string; version: string; status: string; net: number; vat: number; issuedAt: string; lines: PQuoteLine[] }

/**
 * The only door to Priority. It has read methods and nothing else: AC4.5 is enforced by
 * a test that fails if any adapter grows a method outside list/get, or any HTTP write verb appears.
 */
export interface PriorityReadAdapter {
  readonly mode: "mock";
  readonly company: "DEMO-A" | "DEMO-B";
  listItems(): Promise<PItem[]>;
  listCustomers(): Promise<PCustomer[]>;
  listOrders(): Promise<POrder[]>;
  listWorkOrders(): Promise<PWorkOrder[]>;
  listShipments(): Promise<PShipment[]>;
  listInvoices(): Promise<PInvoice[]>;
  listQuotes(): Promise<PQuote[]>;
  getQuote(quoteId: string): Promise<PQuote | null>;
}
