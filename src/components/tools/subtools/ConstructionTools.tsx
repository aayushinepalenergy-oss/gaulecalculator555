import React, { useEffect, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import { Language, Currency, CalculatorMeta } from '../../../types';
import { translations } from '../../../data/translations';
import { getToolName, getToolDesc } from '../../../data/calculatorList';
import { playSuccessSound, playTapSound } from '../../../utils/audio';
import { saveCalculationToHistory } from '../../../utils/storage';
import { loadToolDraft, saveToolDraft } from '../../../utils/toolDraftStorage';

interface ConstructionToolsDraft {
  landRopani: number;
  landAana: number;
  landPaisa: number;
  landDaam: number;
  wallLength: number;
  wallHeight: number;
  wallThickness: 4 | 9;
  cementWorkType: 'concrete' | 'plaster' | 'brickwork';
  cementAreaVolume: number;
  sandLength: number;
  sandWidth: number;
  sandDepth: number;
  rebarDiameter: number;
  rebarLengthMeters: number;
  rebarRatePerKg: number;
  paintRoomLength: number;
  paintRoomWidth: number;
  paintRoomHeight: number;
  tileRoomLength: number;
  tileRoomWidth: number;
  tileSize: '2x2' | '1x1' | '1x2' | '2x4';
  timberType: 'round' | 'sawn';
  logGirth: number;
  logLength: number;
  sawnWidth: number;
  sawnThick: number;
  sawnLength: number;
  sawnCount: number;
  timberRatePerCft: number;
}

interface ConstructionToolsProps {
  tool: CalculatorMeta;
  language: Language;
  currency: Currency;
  showToast: (msg: string) => void;
}

export const ConstructionTools: React.FC<ConstructionToolsProps> = ({
  tool,
  language,
  currency,
  showToast,
}) => {
  const t = translations[language];

  const initialDraftRef = useRef<Partial<ConstructionToolsDraft> | null>(null);
  if (initialDraftRef.current === null) {
    initialDraftRef.current = loadToolDraft<ConstructionToolsDraft>('subtools_construction') || {};
  }
  const draft = initialDraftRef.current;

  // 1. Land Area State (Nepal Standard)
  const [landRopani, setLandRopani] = useState(draft.landRopani ?? 1);
  const [landAana, setLandAana] = useState(draft.landAana ?? 2);
  const [landPaisa, setLandPaisa] = useState(draft.landPaisa ?? 0);
  const [landDaam, setLandDaam] = useState(draft.landDaam ?? 0);

  // 2. Brick Calc State
  const [wallLength, setWallLength] = useState(draft.wallLength ?? 15);
  const [wallHeight, setWallHeight] = useState(draft.wallHeight ?? 10);
  const [wallThickness, setWallThickness] = useState<4 | 9>(draft.wallThickness ?? 9);

  // 3. Cement Calc State
  const [cementWorkType, setCementWorkType] = useState<'concrete' | 'plaster' | 'brickwork'>(
    draft.cementWorkType ?? 'concrete'
  );
  const [cementAreaVolume, setCementAreaVolume] = useState(draft.cementAreaVolume ?? 100);

  // 4. Sand & Gravel State
  const [sandLength, setSandLength] = useState(draft.sandLength ?? 20);
  const [sandWidth, setSandWidth] = useState(draft.sandWidth ?? 15);
  const [sandDepth, setSandDepth] = useState(draft.sandDepth ?? 0.5);

  // 5. Steel Rebar State
  const [rebarDiameter, setRebarDiameter] = useState<number>(draft.rebarDiameter ?? 12);
  const [rebarLengthMeters, setRebarLengthMeters] = useState<number>(draft.rebarLengthMeters ?? 120);
  const [rebarRatePerKg, setRebarRatePerKg] = useState<number>(draft.rebarRatePerKg ?? 115);

  // 6. Paint Calc State
  const [paintRoomLength, setPaintRoomLength] = useState<number>(draft.paintRoomLength ?? 14);
  const [paintRoomWidth, setPaintRoomWidth] = useState<number>(draft.paintRoomWidth ?? 12);
  const [paintRoomHeight, setPaintRoomHeight] = useState<number>(draft.paintRoomHeight ?? 10);
  const [paintCoats] = useState<number>(2);

  // 7. Tiles & Marble State
  const [tileRoomLength, setTileRoomLength] = useState<number>(draft.tileRoomLength ?? 16);
  const [tileRoomWidth, setTileRoomWidth] = useState<number>(draft.tileRoomWidth ?? 12);
  const [tileSize, setTileSize] = useState<'2x2' | '1x1' | '1x2' | '2x4'>(draft.tileSize ?? '2x2');
  const [tileWastage] = useState<number>(10);

  // 8. Timber CFT & CBM State
  const [timberType, setTimberType] = useState<'round' | 'sawn'>(draft.timberType ?? 'round');
  const [logGirth, setLogGirth] = useState<number>(draft.logGirth ?? 48);
  const [logLength, setLogLength] = useState<number>(draft.logLength ?? 12);
  const [sawnWidth, setSawnWidth] = useState<number>(draft.sawnWidth ?? 4);
  const [sawnThick, setSawnThick] = useState<number>(draft.sawnThick ?? 3);
  const [sawnLength, setSawnLength] = useState<number>(draft.sawnLength ?? 10);
  const [sawnCount, setSawnCount] = useState<number>(draft.sawnCount ?? 5);
  const [timberRatePerCft, setTimberRatePerCft] = useState<number>(draft.timberRatePerCft ?? 3500);

  useEffect(() => {
    saveToolDraft<ConstructionToolsDraft>('subtools_construction', {
      landRopani,
      landAana,
      landPaisa,
      landDaam,
      wallLength,
      wallHeight,
      wallThickness,
      cementWorkType,
      cementAreaVolume,
      sandLength,
      sandWidth,
      sandDepth,
      rebarDiameter,
      rebarLengthMeters,
      rebarRatePerKg,
      paintRoomLength,
      paintRoomWidth,
      paintRoomHeight,
      tileRoomLength,
      tileRoomWidth,
      tileSize,
      timberType,
      logGirth,
      logLength,
      sawnWidth,
      sawnThick,
      sawnLength,
      sawnCount,
      timberRatePerCft,
    });
  }, [
    landRopani,
    landAana,
    landPaisa,
    landDaam,
    wallLength,
    wallHeight,
    wallThickness,
    cementWorkType,
    cementAreaVolume,
    sandLength,
    sandWidth,
    sandDepth,
    rebarDiameter,
    rebarLengthMeters,
    rebarRatePerKg,
    paintRoomLength,
    paintRoomWidth,
    paintRoomHeight,
    tileRoomLength,
    tileRoomWidth,
    tileSize,
    timberType,
    logGirth,
    logLength,
    sawnWidth,
    sawnThick,
    sawnLength,
    sawnCount,
    timberRatePerCft,
  ]);

  // 1. Land Area
  const landSqFt = Math.round(
    landRopani * 5476 + landAana * 342.25 + landPaisa * 85.56 + landDaam * 21.39
  );
  const landSqMeters = +(landSqFt * 0.092903).toFixed(2);
  const landKattha = +(landSqFt / 3645).toFixed(2);
  const landDhur = +(landSqFt / 182.25).toFixed(2);

  // 2. Brick Calc
  const wallArea = wallLength * wallHeight;
  const bricksNeeded = Math.round(wallArea * (wallThickness === 9 ? 9.5 : 4.8));
  const brickCementBags = +(bricksNeeded / 350).toFixed(1);
  const brickSandCft = Math.round(bricksNeeded * 0.18);

  // 3. Cement Calc
  const calculateCementBags = () => {
    if (cementWorkType === 'concrete') return +((cementAreaVolume / 100) * 18).toFixed(1);
    if (cementWorkType === 'plaster') return +((cementAreaVolume / 100) * 1.25).toFixed(1);
    return +((cementAreaVolume / 100) * 2.8).toFixed(1);
  };
  const totalCementBags = calculateCementBags();

  // 4. Sand & Gravel
  const totalVolumeCft = +(sandLength * sandWidth * sandDepth).toFixed(1);
  const totalVolumeCbm = +(totalVolumeCft * 0.0283168).toFixed(2);
  const miniTipperTrips = +(totalVolumeCft / 100).toFixed(1);
  const heavyTipperTrips = +(totalVolumeCft / 350).toFixed(1);

  // 5. Steel Rebar
  const weightPerMeter = +((rebarDiameter * rebarDiameter) / 162.2).toFixed(3);
  const totalSteelWeightKg = Math.round(weightPerMeter * rebarLengthMeters);
  const totalSteelQuintals = +(totalSteelWeightKg / 100).toFixed(2);
  const totalSteelCost = totalSteelWeightKg * rebarRatePerKg;
  const standardRods = +(rebarLengthMeters / 12).toFixed(1);

  // 6. Paint Calc
  const totalWallArea = Math.round(2 * (paintRoomLength + paintRoomWidth) * paintRoomHeight);
  const paintLitersNeeded = Math.max(1, +((totalWallArea * paintCoats) / 120).toFixed(1));
  const primerLiters = +((totalWallArea * 1) / 140).toFixed(1);

  // 7. Tiles Calc
  const tileRoomArea = tileRoomLength * tileRoomWidth;
  const tileSizesInSqFt: Record<string, number> = { '2x2': 4, '1x1': 1, '1x2': 2, '2x4': 8 };
  const singleTileSqFt = tileSizesInSqFt[tileSize] || 4;
  const tilesWithoutWastage = Math.ceil(tileRoomArea / singleTileSqFt);
  const totalTilesNeeded = Math.ceil(tilesWithoutWastage * (1 + tileWastage / 100));
  const tilesPerBox = tileSize === '2x2' ? 4 : tileSize === '2x4' ? 2 : 6;
  const tileBoxesNeeded = Math.ceil(totalTilesNeeded / tilesPerBox);

  // 8. Timber CFT & CBM
  const roundLogCft = +(Math.pow(logGirth / 4, 2) * (logLength / 144)).toFixed(2);
  const sawnTimberCft = +(((sawnThick * sawnWidth * sawnLength) / 144) * sawnCount).toFixed(2);
  const activeTimberCft = timberType === 'round' ? roundLogCft : sawnTimberCft;
  const activeTimberCbm = +(activeTimberCft * 0.0283168).toFixed(3);
  const timberTotalCost = Math.round(activeTimberCft * timberRatePerCft);

  const handleSaveCurrent = (title: string, summary: string, amount: number) => {
    playSuccessSound();
    saveCalculationToHistory({
      toolId: tool.id,
      toolName: getToolName(tool, language),
      date: new Date().toLocaleDateString('en-GB'),
      title,
      summary,
      amount,
      currency,
      details: {
        Tool: tool.nameEn,
        Date: new Date().toLocaleDateString('en-GB'),
      },
    });
    showToast(t.savedToast);
  };

  return (
    <div className="space-y-4 pb-20 select-none">
      {/* Tool Header */}
      <div className="neu-blue-panel p-4 rounded-2xl text-white">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-[15px] font-bold text-white truncate">
            {getToolName(tool, language)}
          </h4>
          <span className="bg-white/15 border border-white/20 text-[#DBEAFE] text-[10px] font-bold px-2.5 py-0.5 rounded-lg shrink-0">
            {language === 'ne' ? 'जग्गा तथा निर्माण' : 'Land & Ghar'}
          </span>
        </div>
        <p className="text-xs text-[#DBEAFE] mt-1">
          {getToolDesc(tool, language)}
        </p>
      </div>

      {/* 1. Land Area Measurement */}
      {tool.id === 'land-area' && (
        <div className="space-y-4">
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <h5 className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB]">रोपनी - आना - पैसा - दाम (पहाडी प्रणाली)</h5>
            <div className="grid grid-cols-4 gap-2 text-xs">
              {[
                { key: 'landRopani', label: 'रोपनी', val: landRopani, set: setLandRopani },
                { key: 'landAana', label: 'आना', val: landAana, set: setLandAana },
                { key: 'landPaisa', label: 'पैसा', val: landPaisa, set: setLandPaisa },
                { key: 'landDaam', label: 'दाम', val: landDaam, set: setLandDaam },
              ].map((f) => (
                <div key={f.label}>
                  <label className="text-[11px] font-semibold text-[#68758A] dark:text-[#94A3B8] block mb-1">{f.label}</label>
                  <input
                    type="number"
                    value={f.val}
                    onChange={(e) => f.set(parseInt(e.target.value) || 0)}
                    className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2 text-center font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="neu-blue-panel text-white rounded-2xl p-4 space-y-3.5">
            <div>
              <span className="text-[11px] text-[#DBEAFE] font-semibold uppercase tracking-wider">जम्मा क्षेत्रफल (Total Land Area)</span>
              <div className="text-2xl sm:text-3xl font-extrabold text-[#FDE68A] mt-0.5 tabular-nums">
                {landSqFt.toLocaleString('en-IN')} वर्ग फिट (Sq.Ft)
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">वर्ग मिटर (m²)</span>
                <p className="font-bold text-white text-xs mt-0.5 tabular-nums">{landSqMeters} m²</p>
              </div>
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">तराई कठ्ठा</span>
                <p className="font-bold text-[#FDE68A] text-xs mt-0.5 tabular-nums">{landKattha} कठ्ठा</p>
              </div>
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">तराई धुर</span>
                <p className="font-bold text-[#BFDBFE] text-xs mt-0.5 tabular-nums">{landDhur} धुर</p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Land Area', `${landSqFt} Sq.Ft (${landKattha} Kattha)`, landSqFt)}
              className="w-full min-h-[44px] bg-white text-[#1B42A3] hover:bg-[#EAF0F8] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 2. Brick Calculator */}
      {tool.id === 'brick-calc' && (
        <div className="space-y-4">
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-1">पर्खाल लम्बाइ (फिट):</label>
                <input
                  type="number"
                  value={wallLength}
                  onChange={(e) => setWallLength(parseFloat(e.target.value) || 0)}
                  className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2.5 px-3 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-1">पर्खाल उचाइ (फिट):</label>
                <input
                  type="number"
                  value={wallHeight}
                  onChange={(e) => setWallHeight(parseFloat(e.target.value) || 0)}
                  className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2.5 px-3 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-1.5">गारोको मोटाइ (Wall Thickness):</label>
              <div className="grid grid-cols-2 gap-2.5 text-xs font-bold">
                <button
                  onClick={() => { playTapSound(); setWallThickness(4); }}
                  className={`min-h-[42px] rounded-xl cursor-pointer ${
                    wallThickness === 4
                      ? 'neu-btn-blue'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  ४ इन्च गारो (Single)
                </button>
                <button
                  onClick={() => { playTapSound(); setWallThickness(9); }}
                  className={`min-h-[42px] rounded-xl cursor-pointer ${
                    wallThickness === 9
                      ? 'neu-btn-blue'
                      : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                  }`}
                >
                  ९ इन्च गारो (Double)
                </button>
              </div>
            </div>
          </div>

          <div className="neu-blue-panel text-white rounded-2xl p-4 space-y-3.5 text-center">
            <span className="text-[11px] text-[#DBEAFE] font-semibold uppercase tracking-wider">चाहिने इँटाको संख्या (Total Bricks)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {bricksNeeded.toLocaleString('en-IN')} गोटा इँटा
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">लाग्ने सिमेन्ट</span>
                <p className="font-bold text-[#FDE68A] text-xs mt-0.5 tabular-nums">लगभग {brickCementBags} बोरा</p>
              </div>
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">लाग्ने बालुवा</span>
                <p className="font-bold text-[#BFDBFE] text-xs mt-0.5 tabular-nums">लगभग {brickSandCft} CFT</p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Brick Calculation', `${bricksNeeded} Bricks`, bricksNeeded)}
              className="w-full min-h-[44px] bg-white text-[#1B42A3] hover:bg-[#EAF0F8] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 3. Cement Calculator */}
      {tool.id === 'cement-calc' && (
        <div className="space-y-4">
          <div className="neu-card rounded-2xl p-4 space-y-3">
            <div>
              <label className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-1.5">निर्माण कार्यको प्रकार (Work Type):</label>
              <div className="grid grid-cols-3 gap-2 text-xs font-bold">
                {[
                  { id: 'concrete', label: 'ढलान (M20)' },
                  { id: 'plaster', label: 'प्लास्टर' },
                  { id: 'brickwork', label: 'गारो मसला' },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => { playTapSound(); setCementWorkType(item.id as 'concrete' | 'plaster' | 'brickwork'); }}
                    className={`min-h-[40px] px-1 rounded-xl text-[11px] cursor-pointer ${
                      cementWorkType === item.id
                        ? 'neu-btn-blue'
                        : 'neu-btn text-[#68758A] dark:text-[#94A3B8]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] block mb-1">
                {cementWorkType === 'concrete' ? 'ढलानको परिमाण (घन फिट CFT):' : 'क्षेत्रफल (वर्ग फिट Sq.Ft):'}
              </label>
              <input
                type="number"
                value={cementAreaVolume}
                onChange={(e) => setCementAreaVolume(parseFloat(e.target.value) || 0)}
                className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2.5 px-3 text-sm font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="neu-blue-panel text-white rounded-2xl p-4 space-y-3 text-center">
            <span className="text-[11px] text-[#DBEAFE] font-semibold uppercase tracking-wider">चाहिने सिमेन्ट (Cement Bags)</span>
            <div className="text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {totalCementBags} बोरा (५० केजी)
            </div>
            <p className="text-xs text-[#DBEAFE]">
              *५% साइट वेस्टेज र नेपाल स्ट्यान्डर्ड अनुपात सहित
            </p>
            <button
              onClick={() => handleSaveCurrent('Cement Bags', `${totalCementBags} Bags`, totalCementBags)}
              className="w-full min-h-[44px] bg-white text-[#1B42A3] hover:bg-[#EAF0F8] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 4. Sand & Gravel Calculator */}
      {tool.id === 'sand-gravel' && (
        <div className="space-y-4">
          <div className="neu-card rounded-2xl p-4">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8] block mb-1">लम्बाइ (फिट):</label>
                <input
                  type="number"
                  value={sandLength}
                  onChange={(e) => setSandLength(parseFloat(e.target.value) || 0)}
                  className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2.5 px-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8] block mb-1">चौडाइ (फिट):</label>
                <input
                  type="number"
                  value={sandWidth}
                  onChange={(e) => setSandWidth(parseFloat(e.target.value) || 0)}
                  className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2.5 px-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#68758A] dark:text-[#94A3B8] block mb-1">गहिराइ (फिट):</label>
                <input
                  type="number"
                  step="0.1"
                  value={sandDepth}
                  onChange={(e) => setSandDepth(parseFloat(e.target.value) || 0)}
                  className="w-full neu-inset-sm focus:ring-2 focus:ring-[#2455C5]/35 rounded-xl py-2.5 px-2 text-xs font-bold text-[#18243A] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="neu-blue-panel text-white rounded-2xl p-4 space-y-3.5 text-center">
            <span className="text-[11px] text-[#DBEAFE] font-semibold uppercase tracking-wider">जम्मा बालुवा/गिट्टी परिमाण (CFT)</span>
            <div className="text-2xl sm:text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {totalVolumeCft} CFT ({totalVolumeCbm} m³)
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">मिनी टिप्पर ट्रिप</span>
                <p className="font-bold text-white text-xs mt-0.5 tabular-nums">लगभग {miniTipperTrips} टिप्पर</p>
              </div>
              <div className="p-2.5 bg-white/12 rounded-xl border border-white/15">
                <span className="text-[#DBEAFE] text-[10px]">ठूलो टिप्पर (१० चक्के)</span>
                <p className="font-bold text-[#BFDBFE] text-xs mt-0.5 tabular-nums">लगभग {heavyTipperTrips} ट्रिप</p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Sand & Gravel', `${totalVolumeCft} CFT (${miniTipperTrips} Tipper)`, totalVolumeCft)}
              className="w-full min-h-[44px] bg-white text-[#1B42A3] hover:bg-[#EAF0F8] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 5. Steel Rebar Calculator */}
      {tool.id === 'steel-rebar' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1.5">डन्डीको मोटाइ (Diameter in mm):</label>
              <div className="grid grid-cols-5 gap-1.5 text-xs font-bold">
                {[8, 10, 12, 16, 20].map((dia) => (
                  <button
                    key={dia}
                    onClick={() => { playTapSound(); setRebarDiameter(dia); }}
                    className={`min-h-[38px] rounded-xl border text-[11px] cursor-pointer tabular-nums ${
                      rebarDiameter === dia
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    {dia} mm
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">कुल लम्बाइ (मिटर):</label>
                <input
                  type="number"
                  value={rebarLengthMeters}
                  onChange={(e) => setRebarLengthMeters(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">दर प्रति केजी (रु):</label>
                <input
                  type="number"
                  value={rebarRatePerKg}
                  onChange={(e) => setRebarRatePerKg(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">कुल डन्डीको तौल (Total Steel Weight)</span>
            <div className="text-2xl sm:text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {totalSteelWeightKg.toLocaleString('en-IN')} केजी ({totalSteelQuintals} क्विन्टल)
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[10px]">१२ मिटर (४० फिट) गोटा</span>
                <p className="font-bold text-white text-xs mt-0.5 tabular-nums">{standardRods} थान डन्डी</p>
              </div>
              <div className="p-2.5 bg-white/10 rounded-lg border border-white/15">
                <span className="text-[#CBD8F5] text-[10px]">कुल रकम (Total Price)</span>
                <p className="font-bold text-[#93C5FD] text-xs mt-0.5 tabular-nums">रु {totalSteelCost.toLocaleString('en-IN')}</p>
              </div>
            </div>
            <button
              onClick={() => handleSaveCurrent('Steel Rebar', `${totalSteelWeightKg} kg (रु ${totalSteelCost})`, totalSteelCost)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 6. Paint Calculator */}
      {tool.id === 'paint-calc' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F]">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">लम्बाइ (फिट):</label>
                <input
                  type="number"
                  value={paintRoomLength}
                  onChange={(e) => setPaintRoomLength(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">चौडाइ (फिट):</label>
                <input
                  type="number"
                  value={paintRoomWidth}
                  onChange={(e) => setPaintRoomWidth(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">उचाइ (फिट):</label>
                <input
                  type="number"
                  value={paintRoomHeight}
                  onChange={(e) => setPaintRoomHeight(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">चाहिने पेन्ट लिटर ({paintCoats} Coats)</span>
            <div className="text-3xl font-extrabold text-[#93C5FD] tabular-nums">
              {paintLitersNeeded} लिटर रङ (Paint)
            </div>
            <p className="text-xs text-[#CBD8F5] tabular-nums">
              लाग्ने प्राइमर्स: लगभग {primerLiters} लिटर (पर्खाल क्षेत्रफल: {totalWallArea} Sq.Ft)
            </p>
            <button
              onClick={() => handleSaveCurrent('Paint Calc', `${paintLitersNeeded} Liters for ${totalWallArea} Sq.Ft`, paintLitersNeeded)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 7. Tiles & Marble Calculator */}
      {tool.id === 'tiles-calc' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">कोठा लम्बाइ (फिट):</label>
                <input
                  type="number"
                  value={tileRoomLength}
                  onChange={(e) => setTileRoomLength(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">कोठा चौडाइ (फिट):</label>
                <input
                  type="number"
                  value={tileRoomWidth}
                  onChange={(e) => setTileRoomWidth(parseFloat(e.target.value) || 0)}
                  className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1.5">टायलको साइज:</label>
              <div className="grid grid-cols-4 gap-1.5 text-xs font-bold">
                {[
                  { id: '2x2', label: '2ft x 2ft' },
                  { id: '1x1', label: '1ft x 1ft' },
                  { id: '1x2', label: '1ft x 2ft' },
                  { id: '2x4', label: '2ft x 4ft' },
                ].map((s) => (
                  <button
                    key={s.id}
                    onClick={() => { playTapSound(); setTileSize(s.id as '2x2' | '1x1' | '1x2' | '2x4'); }}
                    className={`min-h-[38px] rounded-xl border text-[11px] cursor-pointer ${
                      tileSize === s.id
                        ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white border-[#155EEF]'
                        : 'bg-[#F7F9FC] dark:bg-[#17243D] text-[#667085] dark:text-[#94A3B8] border-[#E4EAF2] dark:border-[#22314F]'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">चाहिने टायल संख्या (With 10% Wastage)</span>
            <div className="text-2xl sm:text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {totalTilesNeeded} गोटा टायल ({tileBoxesNeeded} बक्स)
            </div>
            <p className="text-xs text-[#CBD8F5] tabular-nums">
              भुइँ क्षेत्रफल: {tileRoomArea} वर्ग फिट (Sq.Ft)
            </p>
            <button
              onClick={() => handleSaveCurrent('Tiles Calc', `${totalTilesNeeded} Tiles (${tileBoxesNeeded} Boxes)`, totalTilesNeeded)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}

      {/* 8. Timber CFT & CBM Calculator */}
      {tool.id === 'cft-cbm' && (
        <div className="space-y-3.5">
          <div className="bg-white dark:bg-[#111B2E] rounded-xl p-4 border border-[#E4EAF2] dark:border-[#22314F] space-y-3">
            <div className="grid grid-cols-2 gap-1 bg-[#EEF2F7] dark:bg-[#17243D] p-1 rounded-xl text-xs font-bold">
              <button
                onClick={() => { playTapSound(); setTimberType('round'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  timberType === 'round' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                गोलिया काठ (Round Log)
              </button>
              <button
                onClick={() => { playTapSound(); setTimberType('sawn'); }}
                className={`min-h-[40px] rounded-lg transition cursor-pointer ${
                  timberType === 'sawn' ? 'bg-[#155EEF] dark:bg-[#2563EB] text-white' : 'text-[#667085] dark:text-[#94A3B8]'
                }`}
              >
                चिरान काठ (Sawn Timber)
              </button>
            </div>

            {timberType === 'round' ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">गोलाई (Girth Inches):</label>
                  <input
                    type="number"
                    value={logGirth}
                    onChange={(e) => setLogGirth(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">लम्बाइ (Feet):</label>
                  <input
                    type="number"
                    value={logLength}
                    onChange={(e) => setLogLength(parseFloat(e.target.value) || 0)}
                    className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">मोटाइ (इन्च):</label>
                    <input
                      type="number"
                      value={sawnThick}
                      onChange={(e) => setSawnThick(parseFloat(e.target.value) || 0)}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">चौडाइ (इन्च):</label>
                    <input
                      type="number"
                      value={sawnWidth}
                      onChange={(e) => setSawnWidth(parseFloat(e.target.value) || 0)}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#667085] dark:text-[#94A3B8] block mb-1">लम्बाइ (फिट):</label>
                    <input
                      type="number"
                      value={sawnLength}
                      onChange={(e) => setSawnLength(parseFloat(e.target.value) || 0)}
                      className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-2 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">संख्या (No. of Pieces):</label>
                  <input
                    type="number"
                    value={sawnCount}
                    onChange={(e) => setSawnCount(parseInt(e.target.value) || 1)}
                    className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] block mb-1">दर प्रति CFT (रु):</label>
              <input
                type="number"
                value={timberRatePerCft}
                onChange={(e) => setTimberRatePerCft(parseFloat(e.target.value) || 0)}
                className="w-full bg-[#F7F9FC] dark:bg-[#17243D] border border-[#E4EAF2] dark:border-[#22314F] focus:border-[#155EEF] rounded-xl py-2 px-3 text-xs font-bold text-[#172B4D] dark:text-[#EFF4FB] outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="bg-[#12316B] dark:bg-[#0F1B33] text-white rounded-xl p-4 border border-[#0E2654] dark:border-[#1E325C] space-y-3.5 text-center">
            <span className="text-[11px] text-[#CBD8F5] font-semibold uppercase tracking-wider">काठको कुल नाप (CFT & CBM)</span>
            <div className="text-2xl sm:text-3xl font-extrabold text-[#FDE68A] tabular-nums">
              {activeTimberCft} CFT ({activeTimberCbm} m³)
            </div>
            <div className="p-3 bg-white/10 rounded-lg border border-white/15 text-xs flex justify-between items-center tabular-nums">
              <span className="text-[#CBD8F5]">कुल मूल्य (Total Value):</span>
              <span className="font-bold text-[#93C5FD] text-sm">रु {timberTotalCost.toLocaleString('en-IN')}</span>
            </div>
            <button
              onClick={() => handleSaveCurrent('Timber CFT', `${activeTimberCft} CFT (रु ${timberTotalCost})`, timberTotalCost)}
              className="w-full min-h-[42px] bg-white text-[#12316B] hover:bg-[#EFF4FF] rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>हिसाब सुरक्षित गर्नुहोस्</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
