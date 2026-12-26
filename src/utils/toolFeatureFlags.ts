import { CalculatorMeta, Language, ToolCategory } from '../types';
import { getToolDesc, getToolName } from '../data/calculatorList';
import { devanagariToRoman, toAsciiDigits } from './universalTranslator';

export function toggleIdInList(list: string[], id: string): string[] {
  const existing = Array.isArray(list) ? list : [];
  return existing.includes(id)
    ? existing.filter((item) => item !== id)
    : [...existing, id];
}

export function isToolDisabledByConfig(
  tool: Pick<CalculatorMeta, 'id' | 'category'>,
  disabledToolIds: string[],
  disabledCategories: ToolCategory[]
): boolean {
  return (
    disabledToolIds.includes(tool.id) ||
    disabledCategories.includes(tool.category)
  );
}

export function filterAdminTools(
  tools: CalculatorMeta[],
  category: ToolCategory,
  searchQuery: string,
  language: Language
): CalculatorMeta[] {
  const q = toAsciiDigits(searchQuery).trim().toLowerCase();
  return tools.filter((tool) => {
    const matchesCategory = category === 'all' || tool.category === category;
    if (!matchesCategory) return false;
    if (!q) return true;

    const hay = [
      tool.id,
      tool.nameEn,
      tool.nameNe,
      tool.descEn,
      tool.descNe,
      getToolName(tool, language),
      getToolDesc(tool, language),
      devanagariToRoman(tool.nameNe),
      devanagariToRoman(tool.descNe),
    ]
      .join(' ')
      .toLowerCase();

    return toAsciiDigits(hay).includes(q);
  });
}

export function summarizeToolAvailability(
  tools: CalculatorMeta[],
  disabledToolIds: string[],
  disabledCategories: ToolCategory[]
): {
  total: number;
  enabled: number;
  disabled: number;
  categoryCounts: Record<ToolCategory, number>;
} {
  const categoryCounts: Record<ToolCategory, number> = {
    all: tools.length,
    milk: 0,
    shop: 0,
    finance: 0,
    construction: 0,
    dates: 0,
    utilities: 0,
  };

  let disabled = 0;
  for (const tool of tools) {
    categoryCounts[tool.category] = (categoryCounts[tool.category] || 0) + 1;
    if (isToolDisabledByConfig(tool, disabledToolIds, disabledCategories)) {
      disabled += 1;
    }
  }

  return {
    total: tools.length,
    enabled: tools.length - disabled,
    disabled,
    categoryCounts,
  };
}
