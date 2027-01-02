import { TEMPLATE_CATALOG, getTemplateSummary } from '../template-catalog';
import { barberShopTemplate, salonSpaTemplate } from './beauty';
import { consultingTemplate, fitnessTemplate, portfolioTemplate, retailTemplate } from './business-retail-creative';
import { nonprofitTemplate, restaurantTemplate } from './food-community';
import { cleaningServiceTemplate, hvacTemplate } from './home-services';
import { resetSectionCounter, type TemplateDefinition } from './shared';

/**
 * The authored template library. Catalog summaries live in
 * ../template-catalog.ts (client-safe); the full authored definitions
 * live here, server-side. Every catalog entry must have exactly one
 * definition — the catalog test enforces the pairing.
 */
export const TEMPLATE_DEFINITIONS: TemplateDefinition[] = [
  cleaningServiceTemplate,
  barberShopTemplate,
  salonSpaTemplate,
  hvacTemplate,
  restaurantTemplate,
  nonprofitTemplate,
  consultingTemplate,
  fitnessTemplate,
  retailTemplate,
  portfolioTemplate,
];

const DEFINITION_BY_ID = new Map(TEMPLATE_DEFINITIONS.map((definition) => [definition.summary.id, definition]));

export function getTemplateDefinition(id: string): TemplateDefinition | undefined {
  return DEFINITION_BY_ID.get(id);
}

export function allTemplateDefinitions(): TemplateDefinition[] {
  return TEMPLATE_DEFINITIONS;
}

/** Catalog ids with no authored definition (must always be empty). */
export function catalogIdsWithoutDefinitions(): string[] {
  return TEMPLATE_CATALOG.filter((summary) => !DEFINITION_BY_ID.has(summary.id)).map((summary) => summary.id);
}

export { getTemplateSummary, resetSectionCounter };
export type { TemplateDefinition };
