import React from 'react';
import {
  Star,
  Milk,
  Coins,
  Scale,
  TrendingUp,
  MapPin,
  Calculator,
  Calendar,
  Percent,
  Cake,
  Receipt,
  Tag,
  FileCheck,
  ArrowLeftRight,
  Ruler,
  BookOpen,
  Boxes,
  Package,
  Mountain,
  Wrench,
  PaintBucket,
  Grid2x2,
  Trees,
  Landmark,
  CalendarHeart,
  Clock,
  Zap,
  FileText,
  PiggyBank,
  Vault,
  Gem,
  Flame,
  Tractor,
  ScanLine,
  QrCode,
  ScanQrCode,
  Car,
} from 'lucide-react';

interface CalculatorIconProps {
  iconType: string;
  isPinned?: boolean;
  onTogglePin?: (e: React.MouseEvent) => void;
  size?: 'sm' | 'md' | 'lg';
}

interface TonalSpec {
  containerClass: string;
  Icon: React.ComponentType<{ className?: string }>;
}

function getTonalSpec(iconType: string): TonalSpec {
  switch (iconType) {
    case 'gold-silver':
    case 'gold':
    case 'silver':
      return {
        containerClass:
          'bg-[#FEF3C7] dark:bg-[#2D2410] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#4A3B18]',
        Icon: Gem,
      };
    case 'jaap':
      return {
        containerClass:
          'bg-[#FFEDD5] dark:bg-[#2E1E12] text-[#C2410C] dark:text-[#FBBF24] border-[#FED7AA] dark:border-[#4A2E1B]',
        Icon: Flame,
      };
    case 'radhe-jaap':
      return {
        containerClass:
          'bg-[#FCE7F3] dark:bg-[#2E1424] text-[#BE185D] dark:text-[#F9A8D4] border-[#FBCFE8] dark:border-[#501D3A]',
        Icon: Flame,
      };
    case 'tractor':
      return {
        containerClass:
          'bg-[#DCFCE7] dark:bg-[#102A1C] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#1E4D31]',
        Icon: Tractor,
      };
    case 'milk':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: Milk,
      };
    case 'coins':
      return {
        containerClass:
          'bg-[#FEF3C7] dark:bg-[#2D2410] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#4A3B18]',
        Icon: Coins,
      };
    case 'scale-orange':
      return {
        containerClass:
          'bg-[#FFEDD5] dark:bg-[#2E1E12] text-[#9A3412] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#4A2E1B]',
        Icon: Scale,
      };
    case 'trending-up':
    case 'trend-line':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: TrendingUp,
      };
    case 'sip':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: PiggyBank,
      };
    case 'fd':
      return {
        containerClass:
          'bg-[#ECFEFF] dark:bg-[#132A38] text-[#0369A1] dark:text-[#7DD3FC] border-[#BAE6FD] dark:border-[#1E435A]',
        Icon: Vault,
      };
    case 'map-pin':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: MapPin,
      };
    case 'calc':
      return {
        containerClass:
          'bg-[#EEF2F7] dark:bg-[#17243D] text-[#12316B] dark:text-[#CBD5E1] border-[#D8E1EE] dark:border-[#263859]',
        Icon: Calculator,
      };
    case 'calendar':
      return {
        containerClass:
          'bg-[#FEE2E2] dark:bg-[#2F1719] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#4D2427]',
        Icon: Calendar,
      };
    case 'percent':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: Percent,
      };
    case 'sparkles':
      return {
        containerClass:
          'bg-[#FFEDD5] dark:bg-[#2E1E12] text-[#9A3412] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#4A2E1B]',
        Icon: Cake,
      };
    case 'receipt':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: Receipt,
      };
    case 'tag':
      return {
        containerClass:
          'bg-[#FEE2E2] dark:bg-[#2F1719] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#4D2427]',
        Icon: Tag,
      };
    case 'badge-percent':
      return {
        containerClass:
          'bg-[#EEF2F7] dark:bg-[#17243D] text-[#12316B] dark:text-[#CBD5E1] border-[#D8E1EE] dark:border-[#263859]',
        Icon: FileCheck,
      };
    case 'repeat':
      return {
        containerClass:
          'bg-[#ECFEFF] dark:bg-[#132A38] text-[#0369A1] dark:text-[#7DD3FC] border-[#BAE6FD] dark:border-[#1E435A]',
        Icon: ArrowLeftRight,
      };
    case 'scale-blue':
      return {
        containerClass:
          'bg-[#EEF2F7] dark:bg-[#17243D] text-[#12316B] dark:text-[#CBD5E1] border-[#D8E1EE] dark:border-[#263859]',
        Icon: Ruler,
      };
    case 'book-open':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: BookOpen,
      };
    case 'box':
      return {
        containerClass:
          'bg-[#FEE2E2] dark:bg-[#2F1719] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#4D2427]',
        Icon: Boxes,
      };
    case 'layers':
      return {
        containerClass:
          'bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#CBD5E1] border-[#D8E1EE] dark:border-[#263859]',
        Icon: Package,
      };
    case 'mountain':
      return {
        containerClass:
          'bg-[#FEF3C7] dark:bg-[#2D2410] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#4A3B18]',
        Icon: Mountain,
      };
    case 'hammer':
      return {
        containerClass:
          'bg-[#EEF2F7] dark:bg-[#17243D] text-[#172B4D] dark:text-[#CBD5E1] border-[#D8E1EE] dark:border-[#263859]',
        Icon: Wrench,
      };
    case 'roller':
      return {
        containerClass:
          'bg-[#ECFEFF] dark:bg-[#132A38] text-[#0369A1] dark:text-[#7DD3FC] border-[#BAE6FD] dark:border-[#1E435A]',
        Icon: PaintBucket,
      };
    case 'grid':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: Grid2x2,
      };
    case 'tape':
      return {
        containerClass:
          'bg-[#FFEDD5] dark:bg-[#2E1E12] text-[#9A3412] dark:text-[#FDBA74] border-[#FED7AA] dark:border-[#4A2E1B]',
        Icon: Trees,
      };
    case 'landmark':
      return {
        containerClass:
          'bg-[#FEF3C7] dark:bg-[#2D2410] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#4A3B18]',
        Icon: Landmark,
      };
    case 'calendar-heart':
      return {
        containerClass:
          'bg-[#FEE2E2] dark:bg-[#2F1719] text-[#B91C1C] dark:text-[#FCA5A5] border-[#FECACA] dark:border-[#4D2427]',
        Icon: CalendarHeart,
      };
    case 'clock':
      return {
        containerClass:
          'bg-[#EEF2F7] dark:bg-[#17243D] text-[#12316B] dark:text-[#CBD5E1] border-[#D8E1EE] dark:border-[#263859]',
        Icon: Clock,
      };
    case 'zap':
      return {
        containerClass:
          'bg-[#FEF3C7] dark:bg-[#2D2410] text-[#92400E] dark:text-[#FCD34D] border-[#FDE68A] dark:border-[#4A3B18]',
        Icon: Zap,
      };
    case 'doc-scanner':
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: ScanLine,
      };
    case 'qr-generator':
      return {
        containerClass:
          'bg-[#ECFDF5] dark:bg-[#0F2922] text-[#047857] dark:text-[#6EE7B7] border-[#A7F3D0] dark:border-[#1D4B3C]',
        Icon: QrCode,
      };
    case 'qr-scanner':
      return {
        containerClass:
          'bg-[#F3E8FF] dark:bg-[#27173D] text-[#7E22CE] dark:text-[#D8B4FE] border-[#E9D5FF] dark:border-[#43236B]',
        Icon: ScanQrCode,
      };
    case 'car':
      return {
        containerClass:
          'bg-[#E0E7FF] dark:bg-[#1E2547] text-[#3730A3] dark:text-[#A5B4FC] border-[#C7D2FE] dark:border-[#313C72]',
        Icon: Car,
      };
    case 'file-text':
    default:
      return {
        containerClass:
          'bg-[#EFF4FF] dark:bg-[#162B52] text-[#155EEF] dark:text-[#93C5FD] border-[#C7D7FE] dark:border-[#23417A]',
        Icon: FileText,
      };
  }
}

export const CalculatorIcon: React.FC<CalculatorIconProps> = ({
  iconType,
  isPinned = false,
  onTogglePin,
  size = 'md',
}) => {
  const sizeClasses = {
    sm: 'w-11 h-11 rounded-xl',
    md: 'w-12 h-12 rounded-xl',
    lg: 'w-14 h-14 rounded-2xl',
  };

  const iconSizes = {
    sm: 'w-5 h-5 stroke-[1.9]',
    md: 'w-6 h-6 stroke-[1.9]',
    lg: 'w-7 h-7 stroke-[1.9]',
  };

  const { containerClass, Icon } = getTonalSpec(iconType);

  return (
    <div className="relative inline-block select-none">
      <div
        className={`${sizeClasses[size]} neu-card-sm flex items-center justify-center transition-transform active:scale-95`}
      >
        <div className={`w-full h-full ${sizeClasses[size]} ${containerClass} flex items-center justify-center opacity-95`}>
          <Icon className={iconSizes[size]} />
        </div>
      </div>

      {onTogglePin ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin(e);
          }}
          className={`absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full flex items-center justify-center transition-all cursor-pointer z-10 ${
            isPinned
              ? 'bg-amber-500 text-white shadow-sm'
              : 'neu-btn text-[#68758A] dark:text-[#94A3B8] hover:text-amber-600'
          }`}
          aria-label={isPinned ? 'Unpin' : 'Pin to Home'}
        >
          <Star className={`w-3 h-3 ${isPinned ? 'fill-current' : 'stroke-[2.2]'}`} />
        </button>
      ) : isPinned ? (
        <div className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-amber-500 text-white shadow-xs flex items-center justify-center z-10">
          <Star className="w-3 h-3 fill-current" />
        </div>
      ) : null}
    </div>
  );
};
