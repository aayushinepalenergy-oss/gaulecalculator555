/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Hotel & Restaurant POS Order View — Hamro Pasal
 * Rapid touch order-taking, table selection, food categories,
 * customer linking, partial payment, and automatic bill calculation.
 */

import React, { useState, useEffect } from 'react';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  Check,
  Printer,
  User,
  Phone,
  UtensilsCrossed,
  ShoppingBag,
  Bike,
} from 'lucide-react';
import {
  ShopProfile,
  MenuItemOrProduct,
  OrderLineItem,
  OrderType,
  CustomerRecord,
  CustomerOrder,
  PaymentMethod,
} from '../types';
import { pasalStorage } from '../storage/pasalStorage';
import { ReceiptPrintModal } from '../components/ReceiptPrintModal';
import { playTapSound, playSuccessSound } from '../../utils/audio';

interface RestaurantOrderViewProps {
  shop: ShopProfile;
  initialCustomer?: CustomerRecord | null;
  onOrderSaved?: (order: CustomerOrder) => void;
  onOpenCustomerKhata?: (customerId?: string) => void;
}

export const RestaurantOrderView: React.FC<RestaurantOrderViewProps> = ({
  shop,
  initialCustomer,
  onOrderSaved,
  onOpenCustomerKhata,
}) => {
  // Menu items & categories
  const [products, setProducts] = useState<MenuItemOrProduct[]>(pasalStorage.getProducts(shop.id));
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchFoodQuery, setSearchFoodQuery] = useState<string>('');

  // Cart / Order state
  const [cartItems, setCartItems] = useState<OrderLineItem[]>([]);
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [selectedTable, setSelectedTable] = useState<string>('1');
  const [specialInstructions, setSpecialInstructions] = useState<string>('');

  // Customer Linking
  const [customerName, setCustomerName] = useState<string>(initialCustomer?.name || '');
  const [customerMobile, setCustomerMobile] = useState<string>(initialCustomer?.mobile || '');
  const [matchedCustomer, setMatchedCustomer] = useState<CustomerRecord | null>(initialCustomer || null);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState<boolean>(false);

  // Billing & Payment Inputs
  const [discountStr, setDiscountStr] = useState<string>('0');
  const [amountReceivedStr, setAmountReceivedStr] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [savedOrderForPrint, setSavedOrderForPrint] = useState<CustomerOrder | null>(null);
  const [orderNotice, setOrderNotice] = useState<string | null>(null);

  // Load products
  useEffect(() => {
    setProducts(pasalStorage.getProducts(shop.id));
  }, [shop.id]);

  // When initial customer passed
  useEffect(() => {
    if (initialCustomer) {
      setCustomerName(initialCustomer.name);
      setCustomerMobile(initialCustomer.mobile || '');
      setMatchedCustomer(initialCustomer);
    }
  }, [initialCustomer]);

  // Live customer search as owner types
  useEffect(() => {
    if (customerName.trim().length >= 2) {
      const results = pasalStorage.searchCustomers(customerName, shop.id);
      const exact = results.find(
        (c) => c.name.toLowerCase() === customerName.trim().toLowerCase()
      );
      if (exact) {
        setMatchedCustomer(exact);
        if (exact.mobile && !customerMobile) setCustomerMobile(exact.mobile);
      }
    }
  }, [customerName, shop.id, customerMobile]);

  // Categories list
  const categories = ['All', ...Array.from(new Set(products.map((p) => p.category)))];

  // Filtered menu
  const filteredProducts = products.filter((p) => {
    const matchesCat = selectedCategory === 'All' || p.category === selectedCategory;
    const matchesQuery =
      !searchFoodQuery.trim() ||
      p.name.toLowerCase().includes(searchFoodQuery.toLowerCase()) ||
      p.category.toLowerCase().includes(searchFoodQuery.toLowerCase());
    return matchesCat && matchesQuery;
  });

  // Cart operations
  const handleAddToCart = (product: MenuItemOrProduct) => {
    playTapSound();
    setOrderNotice(null);
    setCartItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === product.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          quantity: next[idx].quantity + 1,
          total: (next[idx].quantity + 1) * next[idx].unitPrice,
        };
        return next;
      } else {
        return [
          ...prev,
          {
            productId: product.id,
            productName: product.name,
            category: product.category,
            unitPrice: product.price,
            costPrice: product.costPrice,
            quantity: 1,
            unit: product.unit,
            total: product.price,
          },
        ];
      }
    });
  };

  const handleUpdateQty = (productId: string, delta: number) => {
    playTapSound();
    setCartItems((prev) => {
      return prev
        .map((item) => {
          if (item.productId === productId) {
            const nextQty = item.quantity + delta;
            if (nextQty <= 0) return null;
            return {
              ...item,
              quantity: nextQty,
              total: nextQty * item.unitPrice,
            };
          }
          return item;
        })
        .filter(Boolean) as OrderLineItem[];
    });
  };

  const handleRemoveItem = (productId: string) => {
    playTapSound();
    setCartItems((prev) => prev.filter((i) => i.productId !== productId));
  };

  // Financial calculations
  const subtotal = cartItems.reduce((sum, item) => sum + item.total, 0);
  const discount = Math.min(subtotal, Math.max(0, parseFloat(discountStr) || 0));
  const serviceCharge = shop.serviceChargePercent > 0 ? (subtotal * shop.serviceChargePercent) / 100 : 0;
  const tax = shop.vatPercent > 0 ? ((subtotal - discount + serviceCharge) * shop.vatPercent) / 100 : 0;
  const totalBill = Math.round(subtotal - discount + serviceCharge + tax);

  // Amount received defaults or input
  const amountReceived = amountReceivedStr === '' ? totalBill : Math.max(0, parseFloat(amountReceivedStr) || 0);
  const remainingBalance = Math.max(0, totalBill - amountReceived);

  // Customer previous balance
  const previousCustomerBalance = matchedCustomer ? matchedCustomer.outstandingBalance : 0;
  const totalCustomerDue = previousCustomerBalance + remainingBalance;

  // Save Order
  const handleSaveOrder = () => {
    if (cartItems.length === 0) {
      setOrderNotice('कृपया पहिले खानाका परिकारहरू छान्नुहोस्');
      return;
    }

    playSuccessSound();

    // Link or create customer if name is entered
    let linkedCustomerId: string | undefined = matchedCustomer?.id;
    let finalCustName = customerName.trim() || 'नगद ग्राहक (Walk-in Customer)';

    if (customerName.trim()) {
      const cust = pasalStorage.findOrCreateCustomer(customerName, customerMobile, shop.id);
      linkedCustomerId = cust.id;
      finalCustName = cust.name;
    }

    const newOrder = pasalStorage.createOrder({
      shopId: shop.id,
      orderType,
      tableNumber: orderType === 'dine_in' ? selectedTable : undefined,
      customerId: linkedCustomerId,
      customerName: finalCustName,
      customerMobile: customerMobile.trim() || undefined,
      items: cartItems,
      subtotal,
      discount,
      serviceChargeAmount: Math.round(serviceCharge),
      taxAmount: Math.round(tax),
      totalBill,
      amountReceived,
      remainingBalance,
      paymentMethod,
      status: 'completed',
      notes: specialInstructions,
    });

    // Reset cart
    setCartItems([]);
    setAmountReceivedStr('');
    setSpecialInstructions('');
    setDiscountStr('0');
    setSavedOrderForPrint(newOrder);

    // Refresh matched customer with fresh balance
    if (linkedCustomerId) {
      const fresh = pasalStorage.getCustomerById(linkedCustomerId, shop.id);
      setMatchedCustomer(fresh);
    }

    setOrderNotice(`अर्डर #${newOrder.orderNumber} सुरक्षित भयो!`);
    setTimeout(() => setOrderNotice(null), 3000);

    if (onOrderSaved) onOrderSaved(newOrder);
  };

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Top Banner Notice */}
      {orderNotice && (
        <div className="p-3 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] text-white font-extrabold text-xs flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 stroke-[3]" />
            <span>{orderNotice}</span>
          </div>
          <button
            onClick={() => setOrderNotice(null)}
            className="text-white font-bold p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Responsive Grid: Menu Selector (Left 60%) + Live Bill Panel (Right 40%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT COLUMN: Food Menu Selection */}
        <div className="lg:col-span-7 space-y-3">
          {/* Order Type & Table Selector */}
          <div className="bg-white dark:bg-[#111B2E] p-3.5 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] flex flex-wrap items-center justify-between gap-2.5">
            {/* Order Type Toggle: Dine In, Takeaway, Delivery */}
            <div className="flex bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] p-1 rounded-xl text-xs font-bold">
              {[
                { id: 'dine_in', label: 'डाइन-इन', icon: UtensilsCrossed },
                { id: 'takeaway', label: 'प्याक/टेकअवे', icon: ShoppingBag },
                { id: 'delivery', label: 'डेलिभरी', icon: Bike },
              ].map((t) => {
                const Icon = t.icon;
                const isSelected = orderType === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => {
                      playTapSound();
                      setOrderType(t.id as OrderType);
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                        : 'text-[#667085] dark:text-[#94A3B8] hover:text-[#172B4D] dark:hover:text-[#EFF4FB]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Table Selector (If Dine-In) */}
            {orderType === 'dine_in' && (
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#667085] dark:text-[#94A3B8]">
                <span>टेबल:</span>
                <select
                  value={selectedTable}
                  onChange={(e) => setSelectedTable(e.target.value)}
                  className="bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl px-2.5 py-1.5 text-xs font-extrabold text-[#155EEF] dark:text-[#93C5FD] outline-none"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((num) => (
                    <option key={num} value={num.toString()}>
                      Table {num}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Search Bar & Categories */}
          <div className="bg-white dark:bg-[#111B2E] p-3.5 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-[#667085] dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchFoodQuery}
                onChange={(e) => setSearchFoodQuery(e.target.value)}
                placeholder="खानाको परिकार खोज्नुहोस् (मःमः, खाना, चाउमिन, चिया...)"
                className="w-full min-h-[40px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl py-2 pl-9 pr-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] placeholder-[#667085] dark:placeholder-[#94A3B8] focus:border-[#155EEF] dark:focus:border-[#3B82F6] outline-none"
              />
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => {
                    playTapSound();
                    setSelectedCategory(cat);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedCategory === cat
                      ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white'
                      : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] hover:bg-[#EFF4FF] dark:hover:bg-[#1E2E4E] border border-[#E4EAF2] dark:border-[#22314F]'
                  }`}
                >
                  {cat === 'All' ? 'सबै (All)' : cat}
                </button>
              ))}
            </div>
          </div>

          {/* Food Menu Grid Cards with Photos */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[500px] overflow-y-auto pr-1">
            {filteredProducts.map((food) => {
              const inCart = cartItems.find((i) => i.productId === food.id);
              return (
                <div
                  key={food.id}
                  onClick={() => handleAddToCart(food)}
                  className={`p-2.5 rounded-xl border transition cursor-pointer flex flex-col justify-between active:scale-95 ${
                    inCart
                      ? 'bg-[#EFF4FF] dark:bg-[#162B52] border-[#155EEF] dark:border-[#3B82F6]'
                      : 'bg-white dark:bg-[#111B2E] hover:bg-[#F7F9FC] dark:hover:bg-[#17243D] border-[#E4EAF2] dark:border-[#22314F]'
                  }`}
                >
                  {/* Food Image */}
                  <div className="w-full h-24 rounded-lg overflow-hidden bg-[#F7F9FC] dark:bg-[#17243D] mb-2 relative">
                    {food.imageUrl ? (
                      <img
                        src={food.imageUrl}
                        alt={food.name}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-2xl">
                        🍲
                      </div>
                    )}
                    {inCart && (
                      <div className="absolute top-1.5 right-1.5 bg-[#155EEF] dark:bg-[#2563EB] text-white w-6 h-6 rounded-lg flex items-center justify-center font-black text-xs tabular-nums">
                        {inCart.quantity}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="font-extrabold text-xs text-[#172B4D] dark:text-[#EFF4FB] leading-snug line-clamp-2">
                      {food.name}
                    </p>
                    <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">{food.category}</p>
                  </div>

                  <div className="mt-2 flex items-center justify-between pt-1 border-t border-[#E4EAF2] dark:border-[#22314F] tabular-nums">
                    <span className="font-black text-xs text-[#155EEF] dark:text-[#93C5FD]">रु {food.price}</span>
                    <span className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-bold">/{food.unit}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT COLUMN: Order Cart, Customer Linking & Final Bill */}
        <div className="lg:col-span-5 space-y-3">
          {/* Customer Selection Card */}
          <div className="bg-white dark:bg-[#111B2E] p-3.5 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[#155EEF] dark:text-[#93C5FD]" />
                <span>ग्राहक (Customer / Khata)</span>
              </span>
              {matchedCustomer && (
                <button
                  onClick={() => {
                    playTapSound();
                    if (onOpenCustomerKhata) onOpenCustomerKhata(matchedCustomer.id);
                  }}
                  className="text-[10px] font-extrabold text-[#155EEF] dark:text-[#93C5FD] hover:underline cursor-pointer"
                >
                  खाता विवरण हेर्नुहोस् ›
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="ग्राहकको नाम"
                className="w-full min-h-[38px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              />
              <input
                type="tel"
                value={customerMobile}
                onChange={(e) => setCustomerMobile(e.target.value)}
                placeholder="मोबाइल नम्बर"
                className="w-full min-h-[38px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] tabular-nums outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              />
            </div>

            {/* Matched Customer Balance Banner */}
            {matchedCustomer && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-center justify-between text-xs">
                <div>
                  <p className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] leading-tight">
                    {matchedCustomer.name}
                  </p>
                  <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">अघिल्लो बाँकी उधारो (Previous Balance):</p>
                </div>
                <span className="font-black text-rose-700 dark:text-rose-400 text-sm tabular-nums">
                  रु {matchedCustomer.outstandingBalance.toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {/* Cart Items List */}
          <div className="bg-white dark:bg-[#111B2E] p-4 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] uppercase">
                अर्डर गरिएका परिकार ({cartItems.length})
              </span>
              {cartItems.length > 0 && (
                <button
                  onClick={() => setCartItems([])}
                  className="text-[10px] font-bold text-rose-700 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  खाली गर्नुहोस्
                </button>
              )}
            </div>

            {cartItems.length === 0 ? (
              <div className="text-center py-8 text-[#667085] dark:text-[#94A3B8] space-y-1">
                <p className="text-2xl">🍽️</p>
                <p className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB]">कुनै परिकार छानिएको छैन</p>
                <p className="text-[10px]">देब्रेपट्टीको मेनुबाट परिकार थप्नुहोस्।</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                {cartItems.map((item) => (
                  <div
                    key={item.productId}
                    className="flex items-center justify-between p-2 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-xs"
                  >
                    <div className="min-w-0 flex-1 pr-2">
                      <p className="font-bold text-[#172B4D] dark:text-[#EFF4FB] truncate">{item.productName}</p>
                      <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] tabular-nums">
                        रु {item.unitPrice} × {item.quantity} = <strong className="text-[#172B4D] dark:text-[#EFF4FB]">रु {item.total}</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        onClick={() => handleUpdateQty(item.productId, -1)}
                        className="w-7 h-7 rounded-lg bg-[#EEF2F7] dark:bg-[#22314F] hover:bg-[#E4EAF2] text-[#172B4D] dark:text-[#EFF4FB] flex items-center justify-center font-bold cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center font-black text-xs text-[#172B4D] dark:text-[#EFF4FB] tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => handleUpdateQty(item.productId, 1)}
                        className="w-7 h-7 rounded-lg bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] text-white flex items-center justify-center font-bold cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => handleRemoveItem(item.productId)}
                        className="ml-1 text-[#667085] dark:text-[#94A3B8] hover:text-rose-700 dark:hover:text-rose-400 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Special Instructions */}
            <div>
              <input
                type="text"
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                placeholder="विशेष निर्देशन (उदा: पिरो कम, प्याज नराख्ने)"
                className="w-full min-h-[38px] bg-[#F7F9FC] dark:bg-[#17243D] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-[11px] text-[#172B4D] dark:text-[#EFF4FB] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
              />
            </div>

            {/* Bill Summary Breakdown */}
            <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] space-y-1 text-xs tabular-nums">
              <div className="flex justify-between text-[#667085] dark:text-[#94A3B8] text-[11px]">
                <span>उप-कुल (Subtotal):</span>
                <span>रु {subtotal}</span>
              </div>

              {/* Discount Input */}
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#667085] dark:text-[#94A3B8]">छुट (Discount):</span>
                <input
                  type="number"
                  min="0"
                  value={discountStr}
                  onChange={(e) => setDiscountStr(e.target.value)}
                  className="w-16 bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] rounded px-1.5 py-0.5 text-right font-bold text-xs text-[#172B4D] dark:text-[#EFF4FB]"
                />
              </div>

              <div className="flex justify-between font-black text-sm pt-1.5 border-t border-[#D5DFEE] dark:border-[#293A5C] text-[#172B4D] dark:text-[#EFF4FB]">
                <span>कुल बिल (Total Bill):</span>
                <span className="text-[#155EEF] dark:text-[#93C5FD] font-extrabold text-base">रु {totalBill}</span>
              </div>

              {/* Payment inputs */}
              <div className="pt-2 border-t border-[#E4EAF2] dark:border-[#22314F] space-y-2">
                <div>
                  <div className="flex justify-between text-xs font-bold text-[#667085] dark:text-[#94A3B8] mb-1">
                    <span>प्राप्त रकम (Amount Received):</span>
                    <button
                      type="button"
                      onClick={() => setAmountReceivedStr(totalBill.toString())}
                      className="text-[10px] text-[#155EEF] dark:text-[#93C5FD] hover:underline cursor-pointer"
                    >
                      पूरै रकम (Full)
                    </button>
                  </div>
                  <input
                    type="number"
                    value={amountReceivedStr}
                    onChange={(e) => setAmountReceivedStr(e.target.value)}
                    placeholder={totalBill.toString()}
                    className="w-full min-h-[40px] bg-white dark:bg-[#111B2E] border border-[#D5DFEE] dark:border-[#293A5C] rounded-xl p-2 text-sm font-black text-[#155EEF] dark:text-[#93C5FD] outline-none focus:border-[#155EEF] dark:focus:border-[#3B82F6]"
                  />
                </div>

                <div className="flex justify-between text-xs font-extrabold">
                  <span className="text-[#667085] dark:text-[#94A3B8]">यस अर्डरको बाँकी (Due):</span>
                  <span className={remainingBalance > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}>
                    रु {remainingBalance}
                  </span>
                </div>

                {/* Scenario Calculation Preview: Previous Balance + New Order - Received = Total Due */}
                {matchedCustomer && (
                  <div className="p-2.5 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A] text-[11px] space-y-1 font-medium text-[#172B4D] dark:text-[#EFF4FB]">
                    <div className="flex justify-between">
                      <span>अघिल्लो बाँकी (Previous Balance):</span>
                      <span className="font-bold">रु {previousCustomerBalance}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>नयाँ अर्डर (New Order):</span>
                      <span className="font-bold">+ रु {totalBill}</span>
                    </div>
                    <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-bold">
                      <span>प्राप्त भुक्तानी (Payment):</span>
                      <span>− रु {amountReceived}</span>
                    </div>
                    <div className="pt-1 border-t border-[#C7D7FE] dark:border-[#23417A] flex justify-between font-black text-xs text-rose-700 dark:text-rose-400">
                      <span>ग्राहकको कुल बाँकी (TOTAL DUE):</span>
                      <span>रु {totalCustomerDue}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Save Order & Print Buttons */}
            <button
              onClick={handleSaveOrder}
              disabled={cartItems.length === 0}
              className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-[#155EEF] dark:bg-[#2563EB] hover:bg-[#1249C4] dark:hover:bg-[#1D4ED8] active:scale-95 text-white font-black text-sm transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-5 h-5 stroke-[3]" />
              <span>अर्डर सुरक्षित गर्नुहोस् र बिल जारी गर्नुहोस्</span>
            </button>
          </div>
        </div>
      </div>

      {/* Printable Receipt Modal */}
      {savedOrderForPrint && (
        <ReceiptPrintModal
          isOpen={!!savedOrderForPrint}
          onClose={() => setSavedOrderForPrint(null)}
          order={savedOrderForPrint}
          shop={shop}
          customer={matchedCustomer}
        />
      )}
    </div>
  );
};
