/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Hotel & Business Dashboard — Hamro Pasal
 * Real-time metrics computed directly from database:
 * - Today's Sales, Cash, Credit, Total Outstanding Customer Balance
 * - Today's Orders (Pending, Completed, Cancelled)
 * - Popular food items / products
 * - Daily sales timeline chart
 */

import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  DollarSign,
  CreditCard,
  AlertCircle,
  ShoppingBag,
  Users,
  CheckCircle2,
  Clock,
  Calendar,
  Utensils,
  BarChart3,
  FileSpreadsheet,
} from 'lucide-react';
import { ShopProfile, CustomerOrder } from '../types';
import { pasalStorage } from '../storage/pasalStorage';
import { playTapSound } from '../../utils/audio';

interface PasalDashboardViewProps {
  shop: ShopProfile;
  onNavigateToTab: (tab: 'order' | 'customers' | 'inventory' | 'expenses' | 'udhar_khata') => void;
}

export const PasalDashboardView: React.FC<PasalDashboardViewProps> = ({
  shop,
  onNavigateToTab,
}) => {
  const [metrics, setMetrics] = useState(pasalStorage.getFinancialSummary(shop.id));
  const [orders, setOrders] = useState<CustomerOrder[]>(pasalStorage.getOrders(shop.id));
  const [refreshEpoch, setRefreshEpoch] = useState(Date.now());

  useEffect(() => {
    const unsub = pasalStorage.subscribe(() => {
      setMetrics(pasalStorage.getFinancialSummary(shop.id));
      setOrders(pasalStorage.getOrders(shop.id));
      setRefreshEpoch(Date.now());
    });
    return unsub;
  }, [shop.id]);

  // Compute status counts for today
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const todayOrders = orders.filter((o) => o.createdAt >= startOfToday);

  const completedCount = todayOrders.filter((o) => o.status === 'completed').length;
  const pendingCount = todayOrders.filter((o) => o.status === 'pending' || o.status === 'preparing').length;
  const cancelledCount = todayOrders.filter((o) => o.status === 'cancelled').length;

  // Compute popular items
  const itemCounts = new Map<string, { name: string; count: number; revenue: number }>();
  orders.forEach((o) => {
    if (o.status !== 'cancelled') {
      o.items.forEach((item) => {
        const existing = itemCounts.get(item.productId) || {
          name: item.productName,
          count: 0,
          revenue: 0,
        };
        existing.count += item.quantity;
        existing.revenue += item.total;
        itemCounts.set(item.productId, existing);
      });
    }
  });

  const popularItems = Array.from(itemCounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // Compute last 7 days sales for real bar graph
  const last7Days: { dateStr: string; dayName: string; sales: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    const dayStart = d.getTime();
    const dayEnd = dayStart + 24 * 60 * 60 * 1000;

    const daySales = orders
      .filter((o) => o.createdAt >= dayStart && o.createdAt < dayEnd && o.status !== 'cancelled')
      .reduce((sum, o) => sum + o.totalBill, 0);

    const dayName = d.toLocaleDateString('ne-NP', { weekday: 'short' });
    const dateStr = `${d.getMonth() + 1}/${d.getDate()}`;
    last7Days.push({ dateStr, dayName, sales: daySales });
  }

  const maxDaySales = Math.max(...last7Days.map((d) => d.sales), 1000);

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* 4 PRIMARY METRIC CARDS (REAL DATABASE VALUES) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
        {/* Metric 1: Today's Total Sales */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
          <div className="flex items-center justify-between text-[#155EEF] dark:text-[#93C5FD]">
            <span className="text-[11px] font-extrabold uppercase text-[#667085] dark:text-[#94A3B8]">आजको बिक्री (Sales)</span>
            <span className="p-1.5 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-bold">रु</span>
          </div>
          <p className="text-xl font-black text-[#172B4D] dark:text-[#EFF4FB]">रु {metrics.todaySales.toLocaleString()}</p>
          <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">{metrics.todayOrdersCount} अर्डरहरू</p>
        </div>

        {/* Metric 2: Today's Cash Received */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
          <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
            <span className="text-[11px] font-extrabold uppercase text-[#667085] dark:text-[#94A3B8]">नगद प्राप्त (Cash)</span>
            <span className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40">💵</span>
          </div>
          <p className="text-xl font-black text-emerald-700 dark:text-emerald-400">रु {metrics.todayCash.toLocaleString()}</p>
          <p className="text-[10px] text-[#667085] dark:text-[#94A3B8] font-medium">आज उठेको नगद</p>
        </div>

        {/* Metric 3: Today's Credit Sales (Udhar) */}
        <div className="p-4 rounded-2xl bg-white dark:bg-[#111B2E] border border-[#E4EAF2] dark:border-[#22314F] space-y-1">
          <div className="flex items-center justify-between text-amber-700 dark:text-amber-400">
            <span className="text-[11px] font-extrabold uppercase text-[#667085] dark:text-[#94A3B8]">आजको उधारो (Credit)</span>
            <span className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40">📝</span>
          </div>
          <p className="text-xl font-black text-amber-700 dark:text-amber-400">रु {metrics.todayCredit.toLocaleString()}</p>
          <p className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">आज थपिएको उधारो</p>
        </div>

        {/* Metric 4: Total Outstanding Customer Balance */}
        <div
          onClick={() => {
            playTapSound();
            onNavigateToTab('udhar_khata');
          }}
          className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 space-y-1 cursor-pointer hover:bg-rose-100/70 dark:hover:bg-rose-950/50 transition"
        >
          <div className="flex items-center justify-between text-rose-700 dark:text-rose-400">
            <span className="text-[11px] font-extrabold uppercase text-rose-800 dark:text-rose-300">कुल बाँकी उधारो</span>
            <span className="p-1.5 rounded-lg bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300">⚠️</span>
          </div>
          <p className="text-xl font-black text-rose-700 dark:text-rose-400">रु {metrics.totalOutstanding.toLocaleString()}</p>
          <p className="text-[10px] text-rose-700 dark:text-rose-300 font-extrabold flex items-center gap-1">
            <span>उधार खाता हेर्नुहोस्</span>
            <span>›</span>
          </p>
        </div>
      </div>

      {/* DEDICATED MODULE: UDHAR KHATA (CUSTOMER CREDIT LEDGER) */}
      <div
        onClick={() => {
          playTapSound();
          onNavigateToTab('udhar_khata');
        }}
        className="p-4 rounded-2xl bg-[#12316B] dark:bg-[#0F1B33] text-white cursor-pointer active:scale-[0.99] transition border border-[#0E2654] dark:border-[#1E325C]"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center text-xl flex-shrink-0">
              📕
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-black text-sm sm:text-base tracking-tight leading-tight text-white">
                  उधार खाता (Udhar Khata Ledger)
                </h3>
                <span className="text-[10px] bg-white/15 text-[#93C5FD] font-black px-2 py-0.5 rounded-md uppercase">
                  ACTIVE
                </span>
              </div>
              <p className="text-[11px] text-[#CBD8F5] font-medium mt-0.5 line-clamp-1 tabular-nums">
                कुल बाँकी: रु {metrics.totalOutstanding.toLocaleString()} • आजको असुली, नयाँ उधारो र ग्राहक लेजर
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-white text-[#12316B] px-3 py-2 rounded-xl font-black text-xs flex-shrink-0">
            <span>खाता खोल्नुहोस्</span>
            <span>›</span>
          </div>
        </div>
      </div>

      {/* Today's Order Status Breakdown */}
      <div className="bg-white dark:bg-[#111B2E] p-4 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] uppercase flex items-center gap-1.5">
            <ShoppingBag className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
            <span>आजको अर्डर स्थिति (Today's Orders: {todayOrders.length})</span>
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
          <div className="p-3 rounded-xl bg-[#EFF4FF] dark:bg-[#162B52] border border-[#C7D7FE] dark:border-[#23417A]">
            <p className="text-lg font-black text-[#155EEF] dark:text-[#93C5FD]">{completedCount}</p>
            <p className="text-[10px] font-bold text-[#12316B] dark:text-[#DBEAFE]">सम्पन्न (Completed)</p>
          </div>
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50">
            <p className="text-lg font-black text-amber-700 dark:text-amber-300">{pendingCount}</p>
            <p className="text-[10px] font-bold text-amber-800 dark:text-amber-200">तयारीमा (Preparing)</p>
          </div>
          <div className="p-3 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F]">
            <p className="text-lg font-black text-[#667085] dark:text-[#94A3B8]">{cancelledCount}</p>
            <p className="text-[10px] font-bold text-[#667085] dark:text-[#94A3B8]">रद्द (Cancelled)</p>
          </div>
        </div>
      </div>

      {/* Last 7 Days Sales Graph (Real Database Data) */}
      <div className="bg-white dark:bg-[#111B2E] p-4 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] uppercase flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
            <span>पछिल्लो ७ दिनको दैनिक बिक्री (7-Day Sales Trend)</span>
          </span>
          <span className="text-xs font-black text-[#155EEF] dark:text-[#93C5FD] tabular-nums">
            महिनाको कुल: रु {metrics.monthlySales.toLocaleString()}
          </span>
        </div>

        {/* CSS Bar Chart */}
        <div className="h-40 flex items-end justify-between gap-2 pt-4 px-2">
          {last7Days.map((d, idx) => {
            const heightPercent = Math.max(8, Math.min(100, Math.round((d.sales / maxDaySales) * 100)));
            const isToday = idx === 6;
            return (
              <div key={idx} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group">
                <span className="text-[9px] font-bold text-[#667085] dark:text-[#94A3B8] font-mono tabular-nums">
                  {d.sales > 0 ? `रु ${d.sales}` : '0'}
                </span>

                <div
                  style={{ height: `${heightPercent}%` }}
                  className={`w-full max-w-[32px] rounded-t-lg transition-all duration-300 ${
                    isToday ? 'bg-[#155EEF] dark:bg-[#3B82F6]' : 'bg-[#D5DFEE] dark:bg-[#22314F] group-hover:bg-[#155EEF]'
                  }`}
                />

                <span className={`text-[10px] font-bold tabular-nums ${isToday ? 'text-[#155EEF] dark:text-[#93C5FD]' : 'text-[#667085] dark:text-[#94A3B8]'}`}>
                  {d.dateStr}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Popular Food Items / Products */}
      <div className="bg-white dark:bg-[#111B2E] p-4 rounded-2xl border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-[#172B4D] dark:text-[#EFF4FB] uppercase flex items-center gap-1.5">
            <Utensils className="w-4 h-4 text-[#155EEF] dark:text-[#93C5FD]" />
            <span>धेरै बिक्री हुने परिकारहरू (Popular Items)</span>
          </span>
          <button
            onClick={() => {
              playTapSound();
              onNavigateToTab('inventory');
            }}
            className="text-[10px] font-extrabold text-[#155EEF] dark:text-[#93C5FD] hover:underline cursor-pointer"
          >
            मेनु हेर्नुहोस् ›
          </button>
        </div>

        {popularItems.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-[#94A3B8] text-center py-4">अझै कुनै अर्डर भएको छैन।</p>
        ) : (
          <div className="space-y-2">
            {popularItems.map((item, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between p-2.5 rounded-xl bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-6 h-6 rounded-lg bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] font-black text-xs flex items-center justify-center flex-shrink-0">
                    {idx + 1}
                  </span>
                  <span className="font-extrabold text-[#172B4D] dark:text-[#EFF4FB] truncate">{item.name}</span>
                </div>
                <div className="text-right flex-shrink-0 tabular-nums">
                  <p className="font-black text-[#172B4D] dark:text-[#EFF4FB]">{item.count} अर्डर</p>
                  <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">रु {item.revenue.toLocaleString()}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
