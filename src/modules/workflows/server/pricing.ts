import "server-only";
import { embeddingsConfig } from "@/lib/env";
import { toCatalogModel } from "@/modules/providers/catalog";
import { readCatalog } from "@/modules/providers/server/catalog-store";
import { embeddingsAvailable } from "@/modules/providers/server/embeddings";
import { defaultChoice, getCompanyModels, resolveModel } from "@/modules/providers/server/models";
import { estimateRun, type RunEstimate } from "../cost";
import type { WfGraph } from "../graph";

/**
 * The cost estimate of one run (`cost.ts`) with this company's rules: each AI step priced with the model it
 * would use — its own choice, else the company's default or Auto's choice for its text (`resolveModel`, the
 * same rules as a run) — and a memory search with the embeddings model's price, as a run charges them. Prices
 * from the catalogue (`ai_models`, our console); nothing written here. Read with the person's session.
 */
export async function estimateFor(companyId: string, graph: WfGraph): Promise<RunEstimate> {
  const [models, catalog] = await Promise.all([getCompanyModels(companyId), readCatalog()]);
  const config = embeddingsConfig();
  const embedding = embeddingsAvailable() ? (catalog.find((m) => m.provider === config.provider && m.api_model_id === config.model) ?? null) : null;
  return estimateRun(
    graph,
    (choice, text) => {
      const resolution = resolveModel(choice ?? defaultChoice(models), models, { text: text.slice(0, 2000), imageCount: 0, attachmentChars: 0, historyTokens: Math.ceil(text.length / 3.5) });
      // A model whose provider has no key here is still priced: it is the one the company chose.
      const model = resolution.ok ? resolution.model : (resolution.model ?? null);
      return model ? { model, auto: resolution.ok && resolution.routing !== null } : null;
    },
    embedding ? toCatalogModel(embedding).pricing : null,
  );
}
