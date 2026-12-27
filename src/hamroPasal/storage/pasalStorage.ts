/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * HAMRO PASAL — Local Storage & Ledger Engine
 * Offline-first, atomic balance calculation, permanent customer Khata
 */

import {
  ShopProfile,
  MenuItemOrProduct,
  CustomerOrder,
  CustomerRecord,
  CustomerPaymentRecord,
  ShopExpense,
  BusinessType,
} from '../types';

import { authManager } from '../../utils/authManager';
import { syncEngine } from '../../firebase/syncEngine';
import {
  moveToRecycleBin,
  isPermanentlyDeletedTombstone,
  isRecordActiveInRecycleBin,
} from '../../utils/recycleBinEngine';
import { RecycleBinCascadeChild } from '../../types';
import { emitUnifiedNotification } from '../../utils/unifiedNotifications';

const SHOPS_KEY = 'hamro_pasal_shops';
const ACTIVE_SHOP_ID_KEY = 'hamro_pasal_active_shop_id';
const PRODUCTS_KEY = 'hamro_pasal_products_';
const ORDERS_KEY = 'hamro_pasal_orders_';
const CUSTOMERS_KEY = 'hamro_pasal_customers_';
const PAYMENTS_KEY = 'hamro_pasal_payments_';
const EXPENSES_KEY = 'hamro_pasal_expenses_';
const PASAL_DEMO_PURGED_KEY = 'hamro_pasal_demo_purged_v1';
const LEGACY_CLAIMED_BY_KEY = 'hamro_pasal_legacy_claimed_by_v1';
const SEEDED_SAMPLE_ITEM_IDS = new Set([
  'food_1', 'food_2', 'food_3', 'food_4', 'food_5', 'food_6', 'food_7', 'food_8', 'food_9',
  'kirana_1', 'kirana_2', 'kirana_3', 'kirana_4', 'kirana_5',
  'cloth_1', 'cloth_2',
  'item_1', 'item_2',
]);

const memoryStore = new Map<string, string>();

function getStorage(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {}
  return memoryStore.get(key) || null;
}

function setStorage(key: string, val: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, val);
    }
  } catch {}
  memoryStore.set(key, val);
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
  } catch {}
  memoryStore.delete(key);
}

type PasalEntityType = 'shop' | 'product' | 'customer' | 'order' | 'payment' | 'expense';
type PasalChangeListener = () => void;

class PasalStorageEngine {
  private listeners: Set<PasalChangeListener> = new Set();

  public subscribe(listener: PasalChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public clearMemoryCache(): void {
    memoryStore.clear();
    this.notify();
  }

  private notify() {
    this.listeners.forEach((l) => l());
  }

  private getActivePrefix(): string {
    try {
      return authManager.getActiveStoragePrefix();
    } catch {
      return 'ghaule_default_';
    }
  }

  private getScopedKey(baseKey: string, prefixOverride?: string): string {
    const prefix = prefixOverride || this.getActivePrefix();
    if (prefixOverride === undefined) {
      this.migrateVerifiedLegacyIfOwnerMatches(prefix);
    }
    return `${prefix}${baseKey}`;
  }

  private migrateVerifiedLegacyIfOwnerMatches(prefix: string): void {
    if (prefix === 'ghaule_default_' || !prefix.startsWith('ghaule_u_')) return;
    const activeUid = authManager.getCurrentUser()?.uid;
    if (!activeUid || prefix !== `ghaule_u_${activeUid}_`) return;

    const claimedBy = getStorage(LEGACY_CLAIMED_BY_KEY);
    if (claimedBy && claimedBy !== prefix) {
      return;
    }
    const legacyShopsRaw = getStorage(SHOPS_KEY);
    if (!legacyShopsRaw) return;
    const scopedShopsKey = `${prefix}${SHOPS_KEY}`;
    if (getStorage(scopedShopsKey)) {
      return;
    }

    try {
      const legacyShops: Array<ShopProfile & { ownerUid?: string }> = JSON.parse(legacyShopsRaw);
      if (Array.isArray(legacyShops) && legacyShops.length > 0) {
        // Migrate ONLY if every legacy shop explicitly carries matching ownerUid (never guess owners)
        const ownerVerified = legacyShops.every((s) => s?.ownerUid && s.ownerUid === activeUid);
        if (!ownerVerified) return;

        setStorage(scopedShopsKey, legacyShopsRaw);
        const legacyActive = getStorage(ACTIVE_SHOP_ID_KEY);
        if (legacyActive) setStorage(`${prefix}${ACTIVE_SHOP_ID_KEY}`, legacyActive);
        legacyShops.forEach((shop) => {
          [PRODUCTS_KEY, ORDERS_KEY, CUSTOMERS_KEY, PAYMENTS_KEY, EXPENSES_KEY].forEach((k) => {
            const val = getStorage(k + shop.id);
            if (val) setStorage(`${prefix}${k}${shop.id}`, val);
          });
        });
        setStorage(LEGACY_CLAIMED_BY_KEY, prefix);
      }
    } catch {
      // ignore malformed legacy payload
    }
  }

  private pushPasalMutation(
    entityType: PasalEntityType,
    itemId: string,
    shopId: string,
    payload: any,
    action: 'set' | 'delete' = 'set'
  ): void {
    try {
      const user = authManager.getCurrentUser();
      if (!user || user.isGuest) return;
      const now = Date.now();
      const recId = `${entityType}_${itemId}`;
      const enriched =
        action === 'delete'
          ? { id: itemId, ownerUid: user.uid, __pasalEntityType: entityType, __pasalShopId: shopId, updatedAt: now }
          : {
              ...payload,
              id: itemId,
              shopId: payload?.shopId || shopId,
              ownerUid: user.uid,
              __pasalEntityType: entityType,
              __pasalShopId: shopId,
              updatedAt: payload?.updatedAt || payload?.timestamp || now,
            };
      void syncEngine.pushItemChange(user.uid, 'hamroPasal', recId, enriched, action);
    } catch {
      // non-fatal
    }
  }

  // -------------------------------------------------------------
  // SHOP MANAGEMENT
  // -------------------------------------------------------------
  public getShops(): ShopProfile[] {
    try {
      const data = getStorage(this.getScopedKey(SHOPS_KEY));
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  public getActiveShopId(): string | null {
    return getStorage(this.getScopedKey(ACTIVE_SHOP_ID_KEY));
  }

  public setActiveShopId(shopId: string) {
    setStorage(this.getScopedKey(ACTIVE_SHOP_ID_KEY), shopId);
    this.notify();
  }

  public getActiveShop(): ShopProfile | null {
    const shops = this.getShops();
    const activeId = this.getActiveShopId();
    if (!activeId) return shops[0] || null;
    return shops.find((s) => s.id === activeId) || shops[0] || null;
  }

  public saveShop(shop: ShopProfile, _isNew: boolean = false): ShopProfile {
    const shops = this.getShops();
    const idx = shops.findIndex((s) => s.id === shop.id);
    const now = Date.now();
    let savedShop: ShopProfile;
    let updated: ShopProfile[];
    if (idx >= 0) {
      savedShop = { ...shop, updatedAt: now };
      updated = [...shops];
      updated[idx] = savedShop;
    } else {
      savedShop = { ...shop, createdAt: shop.createdAt || now, updatedAt: now };
      updated = [...shops, savedShop];
    }
    setStorage(this.getScopedKey(SHOPS_KEY), JSON.stringify(updated));
    this.setActiveShopId(shop.id);
    this.pushPasalMutation('shop', savedShop.id, savedShop.id, savedShop, 'set');

    this.notify();
    return savedShop;
  }

  private purgeLegacySampleProductsIfNeeded(shopId: string): void {
    try {
      const flagKey = this.getScopedKey(`${PASAL_DEMO_PURGED_KEY}_${shopId}`);
      if (getStorage(flagKey) === '1') return;
      const data = getStorage(this.getScopedKey(PRODUCTS_KEY + shopId));
      if (data) {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) {
          const filtered = parsed.filter((p: any) => !SEEDED_SAMPLE_ITEM_IDS.has(p?.id));
          if (filtered.length !== parsed.length) {
            setStorage(this.getScopedKey(PRODUCTS_KEY + shopId), JSON.stringify(filtered));
          }
        }
      }
      setStorage(flagKey, '1');
    } catch {}
  }

  // -------------------------------------------------------------
  // PRODUCTS & MENU ITEMS
  // -------------------------------------------------------------
  public getProducts(shopId?: string): MenuItemOrProduct[] {
    const sId = shopId || this.getActiveShopId();
    if (!sId) return [];
    this.purgeLegacySampleProductsIfNeeded(sId);
    try {
      const data = getStorage(this.getScopedKey(PRODUCTS_KEY + sId));
      if (!data) {
        return [];
      }
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  public saveProduct(product: MenuItemOrProduct): MenuItemOrProduct {
    const products = this.getProducts(product.shopId);
    const idx = products.findIndex((p) => p.id === product.id);
    const now = Date.now();
    let savedProduct: MenuItemOrProduct;
    let updated: MenuItemOrProduct[];
    if (idx >= 0) {
      savedProduct = { ...product, updatedAt: now };
      updated = [...products];
      updated[idx] = savedProduct;
    } else {
      savedProduct = { ...product, createdAt: product.createdAt || now, updatedAt: now };
      updated = [savedProduct, ...products];
    }
    setStorage(this.getScopedKey(PRODUCTS_KEY + product.shopId), JSON.stringify(updated));
    this.pushPasalMutation('product', savedProduct.id, product.shopId, savedProduct, 'set');
    this.notify();
    return savedProduct;
  }

  public deleteProduct(shopId: string, productId: string) {
    const products = this.getProducts(shopId);
    const target = products.find((p) => p.id === productId);
    if (target) {
      moveToRecycleBin({
        originalCollection: 'hamroPasal',
        originalDocumentId: target.id,
        originalSubType: 'pasal_product',
        recordName: target.name || 'Shop Product',
        recordType: 'Shop Product',
        originalModule: 'Hamro Pasal',
        originalData: { ...target, shopId },
      });
    }
    const updated = products.filter((p) => p.id !== productId);
    setStorage(this.getScopedKey(PRODUCTS_KEY + shopId), JSON.stringify(updated));
    this.pushPasalMutation('product', productId, shopId, null, 'delete');
    this.notify();
  }

  // -------------------------------------------------------------
  // CUSTOMER DATABASE & PERMANENT KHATA
  // -------------------------------------------------------------
  public getCustomers(shopId?: string): CustomerRecord[] {
    const sId = shopId || this.getActiveShopId();
    if (!sId) return [];
    try {
      const data = getStorage(this.getScopedKey(CUSTOMERS_KEY + sId));
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  public searchCustomers(query: string, shopId?: string): CustomerRecord[] {
    const customers = this.getCustomers(shopId);
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.mobile && c.mobile.includes(q))
    );
  }

  public getCustomerById(customerId: string, shopId?: string): CustomerRecord | null {
    const customers = this.getCustomers(shopId);
    return customers.find((c) => c.id === customerId) || null;
  }

  public findOrCreateCustomer(name: string, mobile?: string, shopId?: string): CustomerRecord {
    const sId = shopId || this.getActiveShopId() || 'default_shop';
    const customers = this.getCustomers(sId);
    const trimmedName = name.trim();
    const trimmedMobile = (mobile || '').trim();

    // Find existing customer by exact mobile or name
    let found = customers.find((c) => {
      if (trimmedMobile && c.mobile && c.mobile === trimmedMobile) return true;
      return c.name.toLowerCase() === trimmedName.toLowerCase();
    });

    if (found) {
      if (trimmedMobile && !found.mobile) {
        found.mobile = trimmedMobile;
        this.saveCustomerRecord(found);
      }
      return found;
    }

    // Create new customer
    const now = Date.now();
    const newCustomer: CustomerRecord = {
      id: 'cust_' + now + '_' + Math.floor(Math.random() * 1000),
      shopId: sId,
      name: trimmedName,
      mobile: trimmedMobile,
      totalLifetimePurchases: 0,
      totalAmountPaid: 0,
      outstandingBalance: 0,
      lastVisitTimestamp: now,
      createdAt: now,
      updatedAt: now,
    };

    const updated = [newCustomer, ...customers];
    setStorage(this.getScopedKey(CUSTOMERS_KEY + sId), JSON.stringify(updated));
    this.pushPasalMutation('customer', newCustomer.id, sId, newCustomer, 'set');
    this.notify();
    return newCustomer;
  }

  public saveCustomerRecord(customer: CustomerRecord): CustomerRecord {
    const customers = this.getCustomers(customer.shopId);
    const idx = customers.findIndex((c) => c.id === customer.id);
    const now = Date.now();
    const savedCustomer = { ...customer, updatedAt: now };
    let updated: CustomerRecord[];
    if (idx >= 0) {
      updated = [...customers];
      updated[idx] = savedCustomer;
    } else {
      updated = [savedCustomer, ...customers];
    }
    setStorage(this.getScopedKey(CUSTOMERS_KEY + customer.shopId), JSON.stringify(updated));
    this.pushPasalMutation('customer', savedCustomer.id, customer.shopId, savedCustomer, 'set');
    this.notify();
    return savedCustomer;
  }

  public deleteCustomer(shopId: string, customerId: string) {
    const customers = this.getCustomers(shopId);
    const target = customers.find((c) => c.id === customerId);
    const orders = this.getOrders(shopId);
    const customerOrders = orders.filter((o) => o.customerId === customerId);
    const payments = this.getPayments(shopId);
    const customerPayments = payments.filter((p) => p.customerId === customerId);

    if (target) {
      const cascadeChildren: RecycleBinCascadeChild[] = [
        ...customerOrders.map((o) => ({
          collection: 'hamroPasal',
          documentId: o.id,
          subType: 'pasal_order',
          data: { ...o, shopId },
        })),
        ...customerPayments.map((p) => ({
          collection: 'hamroPasal',
          documentId: p.id,
          subType: 'pasal_payment',
          data: { ...p, shopId },
        })),
      ];
      moveToRecycleBin({
        originalCollection: 'hamroPasal',
        originalDocumentId: target.id,
        originalSubType: 'pasal_customer',
        recordName: target.name || 'Shop Customer',
        recordType: 'Shop Customer Khata',
        originalModule: 'Hamro Pasal',
        originalData: { ...target, shopId },
        cascadeChildren,
      });
    }

    const updatedCustomers = customers.filter((c) => c.id !== customerId);
    setStorage(this.getScopedKey(CUSTOMERS_KEY + shopId), JSON.stringify(updatedCustomers));
    this.pushPasalMutation('customer', customerId, shopId, null, 'delete');

    customerOrders.forEach((o) => {
      this.pushPasalMutation('order', o.id, shopId, null, 'delete');
    });
    const updatedOrders = orders.filter((o) => o.customerId !== customerId);
    setStorage(this.getScopedKey(ORDERS_KEY + shopId), JSON.stringify(updatedOrders));

    customerPayments.forEach((p) => {
      this.pushPasalMutation('payment', p.id, shopId, null, 'delete');
    });
    const updatedPayments = payments.filter((p) => p.customerId !== customerId);
    setStorage(this.getScopedKey(PAYMENTS_KEY + shopId), JSON.stringify(updatedPayments));

    this.notify();
  }

  // -------------------------------------------------------------
  // ORDERS & ATOMIC LEDGER TRANSACTIONS
  // -------------------------------------------------------------
  public getOrders(shopId?: string): CustomerOrder[] {
    const sId = shopId || this.getActiveShopId();
    if (!sId) return [];
    try {
      const data = getStorage(this.getScopedKey(ORDERS_KEY + sId));
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  public getCustomerOrders(customerId: string, shopId?: string): CustomerOrder[] {
    const orders = this.getOrders(shopId);
    return orders.filter((o) => o.customerId === customerId);
  }

  public getCustomerPayments(customerId: string, shopId?: string): CustomerPaymentRecord[] {
    const payments = this.getPayments(shopId);
    return payments.filter((p) => p.customerId === customerId);
  }

  public getPayments(shopId?: string): CustomerPaymentRecord[] {
    const sId = shopId || this.getActiveShopId();
    if (!sId) return [];
    try {
      const data = getStorage(this.getScopedKey(PAYMENTS_KEY + sId));
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  /**
   * Creates a new order, saves line items, deducts stock if applicable,
   * creates payment record if amountReceived > 0, and atomically updates customer Khata balance!
   */
  public createOrder(
    orderData: Omit<CustomerOrder, 'id' | 'orderNumber' | 'createdAt' | 'updatedAt'>
  ): CustomerOrder {
    const sId = orderData.shopId;
    const existingOrders = this.getOrders(sId);
    const nextOrderNumber = existingOrders.length > 0
      ? Math.max(...existingOrders.map((o) => o.orderNumber || 0)) + 1
      : 101;

    const now = Date.now();
    const newOrder: CustomerOrder = {
      ...orderData,
      id: 'ord_' + now + '_' + Math.floor(Math.random() * 1000),
      orderNumber: nextOrderNumber,
      createdAt: (orderData as any).createdAt || now,
      updatedAt: now,
    };

    // 1. Save order to shop's order journal
    const updatedOrders = [newOrder, ...existingOrders];
    setStorage(this.getScopedKey(ORDERS_KEY + sId), JSON.stringify(updatedOrders));
    this.pushPasalMutation('order', newOrder.id, sId, newOrder, 'set');

    // 2. If customer is linked, update their permanent Khata
    if (newOrder.customerId) {
      const customer = this.getCustomerById(newOrder.customerId, sId);
      if (customer) {
        // Record payment if customer paid anything upon order creation
        if (newOrder.amountReceived > 0) {
          const paymentRecord: CustomerPaymentRecord = {
            id: 'pay_' + now + '_' + Math.floor(Math.random() * 1000),
            shopId: sId,
            customerId: customer.id,
            customerName: customer.name,
            orderId: newOrder.id,
            amount: newOrder.amountReceived,
            paymentMethod: newOrder.paymentMethod,
            notes: `Payment for Order #${newOrder.orderNumber}`,
            remainingBalanceAfterPayment: 0, // Recalculated below
            timestamp: now,
          };
          const existingPayments = this.getPayments(sId);
          setStorage(this.getScopedKey(PAYMENTS_KEY + sId), JSON.stringify([paymentRecord, ...existingPayments]));
          this.pushPasalMutation('payment', paymentRecord.id, sId, paymentRecord, 'set');
        }

        // Recalculate customer lifetime purchases and outstanding balance
        this.recalculateCustomerBalance(customer.id, sId);
      }
    }

    // 3. Deduct stock for inventory products
    if (orderData.items && orderData.items.length > 0) {
      const products = this.getProducts(sId);
      let changed = false;
      const modifiedProducts: MenuItemOrProduct[] = [];
      const updatedProducts = products.map((prod) => {
        const matchingItem = orderData.items.find((i) => i.productId === prod.id);
        if (matchingItem && prod.stockQty > 0) {
          changed = true;
          const nextProd = {
            ...prod,
            stockQty: Math.max(0, prod.stockQty - matchingItem.quantity),
            updatedAt: Date.now(),
          };
          modifiedProducts.push(nextProd);
          return nextProd;
        }
        return prod;
      });
      if (changed) {
        setStorage(this.getScopedKey(PRODUCTS_KEY + sId), JSON.stringify(updatedProducts));
        modifiedProducts.forEach((p) => this.pushPasalMutation('product', p.id, sId, p, 'set'));
      }
    }

    this.notify();
    const activeOwnerUid = authManager.getCurrentUser()?.uid || 'guest_local';
    emitUnifiedNotification({
      ownerUid: activeOwnerUid,
      title: `Invoice Created (#${newOrder.orderNumber})`,
      message: `${newOrder.customerName || 'Walk-in Customer'} — रु ${Number(newOrder.totalBill || 0).toLocaleString()}`,
      type: 'invoice_created',
      relatedModule: 'hamro_pasal',
      relatedRecordId: newOrder.id,
      dedupKey: `pasal_ord_${newOrder.id}`,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    return newOrder;
  }

  /**
   * Collects payment against customer's outstanding balance
   */
  public collectCustomerPayment(
    customerId: string,
    amount: number,
    paymentMethod: CustomerOrder['paymentMethod'],
    notes?: string,
    shopId?: string,
    customTimestamp?: number
  ): CustomerPaymentRecord {
    const sId = shopId || this.getActiveShopId() || 'default_shop';
    const customer = this.getCustomerById(customerId, sId);
    if (!customer) {
      throw new Error('Customer not found');
    }

    const currentBalance = customer.outstandingBalance;
    const newRemainingBalance = Math.max(0, currentBalance - amount);
    const now = Date.now();

    const paymentRecord: CustomerPaymentRecord = {
      id: 'pay_' + now + '_' + Math.floor(Math.random() * 1000),
      shopId: sId,
      customerId: customer.id,
      customerName: customer.name,
      amount: amount,
      paymentMethod: paymentMethod,
      notes: notes || 'Debt collection payment',
      remainingBalanceAfterPayment: newRemainingBalance,
      timestamp: customTimestamp || now,
    };

    const existingPayments = this.getPayments(sId);
    setStorage(this.getScopedKey(PAYMENTS_KEY + sId), JSON.stringify([paymentRecord, ...existingPayments]));
    this.pushPasalMutation('payment', paymentRecord.id, sId, paymentRecord, 'set');

    // Recalculate customer's balance
    this.recalculateCustomerBalance(customerId, sId);

    this.notify();
    const activeOwnerUid = authManager.getCurrentUser()?.uid || 'guest_local';
    emitUnifiedNotification({
      ownerUid: activeOwnerUid,
      title: 'Hisab Updated',
      message: `Payment रु ${amount.toLocaleString()} received from ${customer.name} (Remaining: रु ${newRemainingBalance.toLocaleString()}).`,
      type: 'hisab_updated',
      relatedModule: 'hamro_pasal',
      relatedRecordId: customer.id,
      dedupKey: `pasal_pay_${paymentRecord.id}`,
      triggerOsPush: false,
      triggerAlertCue: false,
    });
    return paymentRecord;
  }

  /**
   * Safe Audit Adjustment: logs corrections without silently tampering with old records
   */
  public recordAuditAdjustment(
    customerId: string,
    amount: number,
    type: 'adjustment_credit' | 'adjustment_debit',
    reason: string,
    shopId?: string
  ): CustomerPaymentRecord {
    const sId = shopId || this.getActiveShopId() || 'default_shop';
    const customer = this.getCustomerById(customerId, sId);
    if (!customer) {
      throw new Error('Customer not found for adjustment');
    }

    const now = Date.now();
    const adjustmentRecord: CustomerPaymentRecord = {
      id: 'adj_' + now + '_' + Math.floor(Math.random() * 1000),
      shopId: sId,
      customerId: customer.id,
      customerName: customer.name,
      amount: Math.abs(amount),
      paymentMethod: 'cash',
      notes: `[Audit Adjustment] ${reason}`,
      remainingBalanceAfterPayment: 0,
      entryType: type,
      timestamp: now,
    };

    const existingPayments = this.getPayments(sId);
    setStorage(this.getScopedKey(PAYMENTS_KEY + sId), JSON.stringify([adjustmentRecord, ...existingPayments]));
    this.pushPasalMutation('payment', adjustmentRecord.id, sId, adjustmentRecord, 'set');

    this.recalculateCustomerBalance(customerId, sId);
    this.notify();
    return adjustmentRecord;
  }

  /**
   * Recalculates customer's exact lifetime purchases, payments, and outstanding balance
   * Prevents drift or overwrite errors!
   */
  public recalculateCustomerBalance(customerId: string, shopId: string): CustomerRecord | null {
    const customer = this.getCustomerById(customerId, shopId);
    if (!customer) return null;

    const orders = this.getCustomerOrders(customerId, shopId);
    const payments = this.getCustomerPayments(customerId, shopId);

    // Total lifetime billed: orders + debit adjustments
    let totalLifetimePurchases = orders.reduce((sum, o) => sum + (o.totalBill || 0), 0);

    // Total lifetime payments received: regular payments + credit adjustments
    let totalAmountPaid = 0;

    payments.forEach((p) => {
      if (p.entryType === 'adjustment_debit') {
        totalLifetimePurchases += (p.amount || 0);
      } else {
        totalAmountPaid += (p.amount || 0);
      }
    });

    // Outstanding balance = Total Billed - Total Paid
    const outstandingBalance = Math.max(0, totalLifetimePurchases - totalAmountPaid);

    const updatedCustomer: CustomerRecord = {
      ...customer,
      totalLifetimePurchases,
      totalAmountPaid,
      outstandingBalance,
      lastVisitTimestamp: orders.length > 0 ? orders[0].createdAt : customer.lastVisitTimestamp,
      updatedAt: Date.now(),
    };

    this.saveCustomerRecord(updatedCustomer);
    return updatedCustomer;
  }

  // -------------------------------------------------------------
  // EXPENSES
  // -------------------------------------------------------------
  public getExpenses(shopId?: string): ShopExpense[] {
    const sId = shopId || this.getActiveShopId();
    if (!sId) return [];
    try {
      const data = getStorage(this.getScopedKey(EXPENSES_KEY + sId));
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  public createExpense(expense: Omit<ShopExpense, 'id' | 'timestamp'>): ShopExpense {
    const sId = expense.shopId;
    const existing = this.getExpenses(sId);
    const now = Date.now();
    const newExpense: ShopExpense = {
      ...expense,
      id: 'exp_' + now + '_' + Math.floor(Math.random() * 1000),
      timestamp: now,
    };
    const updated = [newExpense, ...existing];
    setStorage(this.getScopedKey(EXPENSES_KEY + sId), JSON.stringify(updated));
    this.pushPasalMutation('expense', newExpense.id, sId, newExpense, 'set');
    this.notify();
    return newExpense;
  }

  public deleteExpense(shopId: string, expenseId: string) {
    const existing = this.getExpenses(shopId);
    const target = existing.find((e) => e.id === expenseId);
    if (target) {
      moveToRecycleBin({
        originalCollection: 'hamroPasal',
        originalDocumentId: target.id,
        originalSubType: 'pasal_expense',
        recordName: target.title || target.category || 'Shop Expense',
        recordType: 'Shop Expense',
        originalModule: 'Hamro Pasal',
        originalData: { ...target, shopId },
      });
    }
    const updated = existing.filter((e) => e.id !== expenseId);
    setStorage(this.getScopedKey(EXPENSES_KEY + shopId), JSON.stringify(updated));
    this.pushPasalMutation('expense', expenseId, shopId, null, 'delete');
    this.notify();
  }

  // -------------------------------------------------------------
  // FINANCIAL ANALYTICS & DASHBOARD METRICS
  // -------------------------------------------------------------
  public getFinancialSummary(shopId?: string) {
    const sId = shopId || this.getActiveShopId();
    if (!sId) {
      return {
        todaySales: 0,
        todayCash: 0,
        todayCredit: 0,
        todayOrdersCount: 0,
        totalOutstanding: 0,
        totalCustomersCount: 0,
        monthlySales: 0,
        totalExpenses: 0,
        netProfit: 0,
      };
    }

    const orders = this.getOrders(sId);
    const payments = this.getPayments(sId);
    const customers = this.getCustomers(sId);
    const expenses = this.getExpenses(sId);

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    // Today's orders
    const todayOrders = orders.filter((o) => o.createdAt >= startOfToday && o.status !== 'cancelled');
    const todaySales = todayOrders.reduce((sum, o) => sum + o.totalBill, 0);
    const todayCash = todayOrders.reduce((sum, o) => sum + o.amountReceived, 0);
    const todayCredit = Math.max(0, todaySales - todayCash);

    // Monthly orders
    const monthlyOrders = orders.filter((o) => o.createdAt >= startOfMonth && o.status !== 'cancelled');
    const monthlySales = monthlyOrders.reduce((sum, o) => sum + o.totalBill, 0);

    // Total Outstanding balance across all customers
    const totalOutstanding = customers.reduce((sum, c) => sum + (c.outstandingBalance || 0), 0);

    // Total expenses this month
    const totalExpenses = expenses
      .filter((e) => e.timestamp >= startOfMonth)
      .reduce((sum, e) => sum + e.amount, 0);

    // Approximate Cost of Goods Sold (COGS)
    let totalCogs = 0;
    monthlyOrders.forEach((o) => {
      o.items.forEach((item) => {
        totalCogs += (item.costPrice || item.unitPrice * 0.6) * item.quantity;
      });
    });

    const grossProfit = Math.max(0, monthlySales - totalCogs);
    const netProfit = grossProfit - totalExpenses;

    return {
      todaySales,
      todayCash,
      todayCredit,
      todayOrdersCount: todayOrders.length,
      totalOutstanding,
      totalCustomersCount: customers.length,
      monthlySales,
      totalExpenses,
      netProfit,
    };
  }

  /**
   * Dedicated Metrics for UDHAR KHATA (Customer Credit Ledger)
   * 1. Total Outstanding (कुल बाकी उधार)
   * 2. Today's New Udhar (आज दिया गया नया उधार)
   * 3. Today's Recovered Udhar (आज वसूल किया गया पैसा)
   * 4. Total Debtors Count (कुल उधार वाले ग्राहक)
   * 5. Top Defaulters / Debtors (सबसे ज्यादा बकाया वाले ग्राहक)
   */
  public getUdharKhataMetrics(shopId?: string) {
    const sId = shopId || this.getActiveShopId();
    if (!sId) {
      return {
        totalOutstanding: 0,
        todayNewUdhar: 0,
        todayCollectedUdhar: 0,
        totalDebtorsCount: 0,
        totalCustomersCount: 0,
        topDebtors: [] as CustomerRecord[],
      };
    }

    const customers = this.getCustomers(sId);
    const orders = this.getOrders(sId);
    const payments = this.getPayments(sId);

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    // 1. Total outstanding
    const totalOutstanding = customers.reduce((sum, c) => sum + (c.outstandingBalance || 0), 0);

    // 2. Today's new udhar given (orders created today with remaining balance > 0)
    const todayOrders = orders.filter((o) => o.createdAt >= startOfToday && o.status !== 'cancelled');
    const todayNewUdhar = todayOrders.reduce((sum, o) => {
      const unpaid = Math.max(0, (o.totalBill || 0) - (o.amountReceived || 0));
      return sum + unpaid;
    }, 0);

    // 3. Today's collected payments (all payments / debt collections timestamped today)
    const todayPayments = payments.filter((p) => p.timestamp >= startOfToday && p.entryType !== 'adjustment_debit');
    const todayCollectedUdhar = todayPayments.reduce((sum, p) => sum + (p.amount || 0), 0);

    // 4. Customers with positive outstanding balance
    const debtors = customers.filter((c) => (c.outstandingBalance || 0) > 0);
    const totalDebtorsCount = debtors.length;

    // 5. Top debtors sorted by outstanding balance descending
    const topDebtors = [...debtors].sort((a, b) => (b.outstandingBalance || 0) - (a.outstandingBalance || 0)).slice(0, 5);

    return {
      totalOutstanding,
      todayNewUdhar,
      todayCollectedUdhar,
      totalDebtorsCount,
      totalCustomersCount: customers.length,
      topDebtors,
    };
  }

  // -------------------------------------------------------------
  // CLEAR ALL SHOP DATA (For testing or reset)
  // -------------------------------------------------------------
  public clearShopData(shopId: string) {
    removeStorage(this.getScopedKey(PRODUCTS_KEY + shopId));
    removeStorage(this.getScopedKey(ORDERS_KEY + shopId));
    removeStorage(this.getScopedKey(CUSTOMERS_KEY + shopId));
    removeStorage(this.getScopedKey(PAYMENTS_KEY + shopId));
    removeStorage(this.getScopedKey(EXPENSES_KEY + shopId));
    this.notify();
  }

  /**
   * Duplicate-free remote merge strictly scoped to `uid`.
   * Safely merges shops, products, customers, orders, payments, and expenses from Firestore
   * without touching any other account's partition.
   */
  public applyRemotePasalChangesForUid(
    uid: string,
    changedDocs: Array<{ type?: string; id: string; data: any }>
  ): boolean {
    if (!uid || uid.startsWith('guest_') || !Array.isArray(changedDocs) || changedDocs.length === 0) {
      return false;
    }

    const prefix = `ghaule_u_${uid}_`;
    let anyChanged = false;

    const readJson = <T,>(key: string): T[] => {
      try {
        const raw = getStorage(`${prefix}${key}`);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };

    const writeJson = (key: string, arr: any[]) => {
      setStorage(`${prefix}${key}`, JSON.stringify(arr));
    };

    const inferEntityType = (docId: string, d: any): PasalEntityType | null => {
      if (d?.__pasalEntityType) return d.__pasalEntityType as PasalEntityType;
      if (docId.startsWith('shop_') || ('ownerName' in (d || {}) && 'businessType' in (d || {}))) return 'shop';
      if (docId.startsWith('product_') || 'sellingPrice' in (d || {})) return 'product';
      if (docId.startsWith('customer_') || 'outstandingBalance' in (d || {})) return 'customer';
      if (docId.startsWith('order_') || 'totalBill' in (d || {})) return 'order';
      if (docId.startsWith('payment_') || 'paymentMethod' in (d || {})) return 'payment';
      if (docId.startsWith('expense_') || 'category' in (d || {})) return 'expense';
      return null;
    };

    const mergeIntoList = <T extends { id: string }>(list: T[], item: any): { next: T[]; changed: boolean } => {
      const idx = list.findIndex((x) => x.id === item.id);
      const rTs = Number(item.updatedAt || item.timestamp || item.createdAt || 0);
      if (idx < 0) {
        return { next: [item as T, ...list], changed: true };
      }
      const existing = list[idx] as any;
      const lTs = Number(existing.updatedAt || existing.timestamp || existing.createdAt || 0);
      if (rTs > lTs) {
        const next = [...list];
        next[idx] = { ...existing, ...item };
        return { next, changed: true };
      }
      return { next: list, changed: false };
    };

    changedDocs.forEach((entry) => {
      const d = entry?.data;
      if (!d || (d.ownerUid && d.ownerUid !== uid)) return;

      const entityType = inferEntityType(entry.id, d);
      if (!entityType) return;

      const cleanItem = { ...d };
      delete cleanItem.__pasalEntityType;
      delete cleanItem.__pasalShopId;
      delete cleanItem._syncedAt;

      const itemId = cleanItem.id || entry.id.replace(/^(shop|product|customer|order|payment|expense)_/, '');
      cleanItem.id = itemId;
      const incomingTs = Number(cleanItem.updatedAt || cleanItem.timestamp || cleanItem.createdAt || 0);

      if (entry.type !== 'removed') {
        if (
          isPermanentlyDeletedTombstone(uid, 'hamroPasal', itemId) ||
          isRecordActiveInRecycleBin(uid, 'hamroPasal', itemId, incomingTs) ||
          isRecordActiveInRecycleBin(uid, `pasal_${entityType}`, itemId, incomingTs)
        ) {
          return;
        }
      }

      if (entityType === 'shop') {
        const shops = readJson<ShopProfile>(SHOPS_KEY);
        if (entry.type === 'removed') {
          const filtered = shops.filter((s) => s.id !== itemId);
          if (filtered.length !== shops.length) {
            writeJson(SHOPS_KEY, filtered);
            anyChanged = true;
          }
          return;
        }
        const { next, changed } = mergeIntoList(shops, cleanItem);
        if (changed) {
          writeJson(SHOPS_KEY, next);
          if (!getStorage(`${prefix}${ACTIVE_SHOP_ID_KEY}`)) {
            setStorage(`${prefix}${ACTIVE_SHOP_ID_KEY}`, itemId);
          }
          anyChanged = true;
        }
        return;
      }

      const shopId = String(cleanItem.shopId || d.__pasalShopId || '').trim();
      if (!shopId) return;

      const baseMap: Record<Exclude<PasalEntityType, 'shop'>, string> = {
        product: PRODUCTS_KEY + shopId,
        customer: CUSTOMERS_KEY + shopId,
        order: ORDERS_KEY + shopId,
        payment: PAYMENTS_KEY + shopId,
        expense: EXPENSES_KEY + shopId,
      };
      const storageKey = baseMap[entityType];
      const list = readJson<any>(storageKey);

      if (entry.type === 'removed') {
        const filtered = list.filter((x) => x.id !== itemId);
        if (filtered.length !== list.length) {
          writeJson(storageKey, filtered);
          anyChanged = true;
        }
        return;
      }

      const { next, changed } = mergeIntoList(list, cleanItem);
      if (changed) {
        writeJson(storageKey, next);
        anyChanged = true;
      }
    });

    if (anyChanged && authManager.getCurrentUser()?.uid === uid) {
      this.notify();
    }
    return anyChanged;
  }

  public restoreFromRecycleSnapshot(
    subType: string,
    originalData: any,
    cascadeChildren: RecycleBinCascadeChild[] = [],
    strategy: 'check' | 'overwrite' | 'keep_both' = 'check'
  ): { ok: boolean; conflict?: boolean; reason?: string; existingUpdatedAt?: number; restoredId?: string } {
    if (!originalData || !originalData.id) {
      return { ok: false, reason: 'Invalid Hamro Pasal snapshot.' };
    }
    const shopId = String(originalData.shopId || this.getActiveShopId() || 'default_shop');
    const now = Date.now();
    const entityMap: Record<string, { key: string; entity: Exclude<PasalEntityType, 'shop'> }> = {
      pasal_product: { key: PRODUCTS_KEY + shopId, entity: 'product' },
      pasal_customer: { key: CUSTOMERS_KEY + shopId, entity: 'customer' },
      pasal_order: { key: ORDERS_KEY + shopId, entity: 'order' },
      pasal_payment: { key: PAYMENTS_KEY + shopId, entity: 'payment' },
      pasal_expense: { key: EXPENSES_KEY + shopId, entity: 'expense' },
    };
    const meta = entityMap[subType];
    if (!meta) {
      return { ok: false, reason: `Unsupported Hamro Pasal subtype: ${subType}` };
    }

    const readArr = (k: string): any[] => {
      try {
        const raw = getStorage(this.getScopedKey(k));
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };

    const list = readArr(meta.key);
    const existing = list.find((item) => item?.id === originalData.id);
    if (existing && strategy === 'check') {
      return {
        ok: false,
        conflict: true,
        reason: 'An active shop record with this ID already exists.',
        existingUpdatedAt: Number(existing.updatedAt || existing.createdAt || 0),
      };
    }

    const restoredId =
      existing && strategy === 'keep_both'
        ? `${originalData.id}_rest_${now.toString(36)}`
        : originalData.id;
    const restoredRecord = { ...originalData, id: restoredId, shopId, updatedAt: now };

    const nextList =
      existing && strategy === 'overwrite'
        ? list.map((it) => (it?.id === restoredId ? restoredRecord : it))
        : [restoredRecord, ...list.filter((it) => it?.id !== restoredId)];
    setStorage(this.getScopedKey(meta.key), JSON.stringify(nextList));
    this.pushPasalMutation(meta.entity, restoredId, shopId, restoredRecord, 'set');

    for (const child of cascadeChildren) {
      const childMeta = entityMap[child.subType];
      if (!childMeta || !child.data?.id) continue;
      const childList = readArr(childMeta.key);
      const childRecord = {
        ...child.data,
        shopId,
        ...(subType === 'pasal_customer' && restoredId !== originalData.id ? { customerId: restoredId } : {}),
        updatedAt: now,
      };
      const nextChild = [childRecord, ...childList.filter((it) => it?.id !== childRecord.id)];
      setStorage(this.getScopedKey(childMeta.key), JSON.stringify(nextChild));
      this.pushPasalMutation(childMeta.entity, childRecord.id, shopId, childRecord, 'set');
    }

    this.notify();
    return { ok: true, restoredId };
  }
}

export const pasalStorage = new PasalStorageEngine();
