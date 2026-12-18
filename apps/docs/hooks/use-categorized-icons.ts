import { useMemo } from "react";
import type { IconCategory, IconEntry } from "@/lib/types";
import { compareByRelevance, createSearchIndex, scoreDocuments } from "@/lib/search";

export interface CategorySection {
  category: IconCategory;
  icons: IconEntry[];
}

export interface CategorizedIcons {
  // Non-empty sections: in categories.json order, or best match first while searching
  sections: CategorySection[];
  // Matches per category id, including zeros, so the sidebar list stays stable
  counts: Record<string, number>;
  total: number;
}

interface CategoryGroup {
  category: IconCategory;
  all: IconEntry[];
  // Positions of `all` in the search index
  indices: number[];
}

// Groups icons by their primary category once, then filters and ranks each
// group by the query. One memoized result feeds both the sidebar counts and the grid
export function useCategorizedIcons(
  icons: IconEntry[],
  categories: IconCategory[],
  query: string
): CategorizedIcons {
  // Grouping and indexing happen once per icon set, not per keystroke
  const { groups, index, indexed } = useMemo(() => {
    const byId = new Map<string, CategoryGroup>();
    for (const category of categories) {
      byId.set(category.id, { category, all: [], indices: [] });
    }
    const indexed: IconEntry[] = [];
    for (const icon of icons) {
      const group = byId.get(icon.categories[0]);
      if (!group) {
        // The icon build rejects this, so it only happens with stale data
        if (process.env.NODE_ENV !== "production") {
          console.warn(`Icon "${icon.kebabName}" has no known primary category`);
        }
        continue;
      }
      group.all.push(icon);
      group.indices.push(indexed.length);
      indexed.push(icon);
    }
    const index = createSearchIndex(
      indexed.map((icon) => ({
        name: icon.kebabName,
        aliases: icon.aliases,
        tags: icon.tags,
        category: icon.categories[0],
      }))
    );
    return { groups: Array.from(byId.values()), index, indexed };
  }, [icons, categories]);

  return useMemo(() => {
    const scores = scoreDocuments(index, query);
    const ranked: (CategorySection & { best: number })[] = [];
    const counts: Record<string, number> = {};
    let total = 0;

    for (const group of groups) {
      let matches: IconEntry[];
      let best = 0;
      if (scores) {
        const hits = group.indices
          .filter((i) => scores[i] > 0)
          .sort(compareByRelevance(index, scores));
        matches = hits.map((i) => indexed[i]);
        best = hits.length > 0 ? scores[hits[0]] : 0;
      } else {
        // With no query, reuse the precomputed arrays so memoized sections bail out
        matches = group.all;
      }
      counts[group.category.id] = matches.length;
      total += matches.length;
      if (matches.length > 0) {
        ranked.push({ category: group.category, icons: matches, best });
      }
    }

    // The section holding the best match comes first. The sort is stable, so
    // equal scores (and every section with no query) keep categories.json order
    if (scores) ranked.sort((a, b) => b.best - a.best);
    const sections = ranked.map(({ category, icons }) => ({ category, icons }));

    return { sections, counts, total };
  }, [groups, index, indexed, query]);
}
