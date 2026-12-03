import { AppState, Filter, Filters, SpinHistory, LastSearch, initialFilters } from "./state";
import { logSafe } from "../utils/log";
import { deepEqual } from "../utils/deepEqual";
import { applyFilters } from "../utils/filterBusinesses";
import {
	ActionType,
	AppActions,
	SetCategories,
	SetDetail,
	SetFilter,
	SetFilters,
	ResetFilters,
	HydrateFilters,
	SetLocation,
	SetCoords,
	SetResults,
	SetShowFilter,
	AddFavorite,
	RemoveFavorite,
	HydrateFavorites,
	AddBlocked,
	RemoveBlocked,
	HydrateBlocked,
	AddHistory,
	ClearHistory,
	HydrateHistory,
	AddSpinHistory,
	SetSelectedBusiness,
	ShowBusinessModal,
	HideBusinessModal,
	ToggleCategoryFilter,
	ToggleDealbreaker,
	HydrateDealbreakers,
	SetLastSearch,
	RequestSpin,
	FillSavedPlaces,
} from "./actions";
import { fillSavedItems, fillHistory } from "../utils/savedPlaces";
import { CategoryProps, BusinessProps } from "../hooks/useResults";
import { YelpBusiness } from "../types/yelp";
import { FavoriteItem, HistoryItem, HISTORY_MAX_ITEMS } from "../types/favorites";
import { LocationObjectCoords } from "expo-location";

// Normalize history items with sanitization, stable ordering, and cap
function normalizeHistory(items: HistoryItem[]): HistoryItem[] {
  // Helpers kept local to avoid new imports
  const toTimestamp = (t: any): number => {
    if (typeof t === 'number' && Number.isFinite(t)) return t;
    if (typeof t === 'string') {
      const p = Date.parse(t);
      if (Number.isFinite(p)) return p;
    }
    return Date.now();
  };
  const makeId = () => `hist_${Math.random().toString(36).slice(2, 10)}`;

  // 1) Sanitize each item
  const cleaned = (Array.isArray(items) ? items : [])
    .filter(Boolean)
    .map((it: any) => ({
      ...it,
      id: typeof it?.id === 'string' && it.id.length > 0 ? it.id : makeId(),
      selectedAt: toTimestamp(it?.selectedAt),
    }));

  // 2) De-dupe by id (fallback to businessId if present)
  const seen = new Set<string>();
  const deduped: HistoryItem[] = [];
  for (const it of cleaned) {
    const key = (it as any).id ?? (it as any).businessId ?? makeId();
    const k = String(key);
    if (!seen.has(k)) {
      seen.add(k);
      deduped.push(it as HistoryItem);
    }
  }

  // 3) Stable sort: newest first by selectedAt, then by id
  deduped.sort((a: any, b: any) => {
    const ta = toTimestamp(a?.selectedAt);
    const tb = toTimestamp(b?.selectedAt);
    if (tb !== ta) return tb - ta;
    const ida = typeof a?.id === 'string' ? a.id : '';
    const idb = typeof b?.id === 'string' ? b.id : '';
    return ida.localeCompare(idb);
  });

  // 4) Cap to max
  return deduped.slice(0, HISTORY_MAX_ITEMS);
}

// The results shown to the user = filters applied, then blocked businesses
// removed. Blocked lives in state, so the reducer is the single place that
// excludes it — rawResults stays intact (for the "N blocked hidden" count and
// for re-filtering live when a business is blocked/unblocked).
// Effective excluded cuisines = (persistent dealbreakers ∪ this-search excludes)
// − this-search includes. A per-search include always wins over a dealbreaker so
// a user can deliberately search a cuisine they normally never want. Blocked
// places (by id) are removed on top. Provider-agnostic: reads only
// business.categories[].alias via applyFilters.
export function computeVisibleResults(
	rawResults: BusinessProps[],
	filters: Filters,
	blocked: FavoriteItem[],
	dealbreakers: string[],
): BusinessProps[] {
	const blockedIds = new Set(blocked.map(b => b.id));
	const effectiveExcluded = [...new Set([...dealbreakers, ...filters.excludedCategoryIds])]
		.filter(alias => !filters.categoryIds.includes(alias));
	const effectiveFilters = { ...filters, excludedCategoryIds: effectiveExcluded };
	return applyFilters(rawResults, effectiveFilters).filter(b => !blockedIds.has(b.id));
}

export function appReducer(state: AppState, action: AppActions): AppState {
	switch (action.type) {
		case ActionType.SetCategories:
			return {
				...state,
				categories: action.payload.categories,
			};
		case ActionType.SetDetail:
			return {
				...state,
				detail: action.payload.detail,
			};
		case ActionType.SetFilter:
			logSafe(`SetFilter`, { actionType: action.type, payloadKeys: Object.keys(action.payload || {}) });
			return {
				...state,
				filter: {
					...state.filter,
					...action.payload.filter
				},
			};
		case ActionType.SetLocation:
			const newLocation = action.payload.location;
			// A genuine city change (an existing, different location) wipes results
			// to prevent wrong-city roulette picks — and drops the committed search
			// identity with them, since there are no displayed results to reconcile.
			// First-time label population (''→city, e.g. a GPS search's reverse
			// geocode resolving) is NOT a change: results and the committed identity
			// both stay valid (same place, same coords), so radius reconciliation
			// keeps working (#58).
			const locationChanged = state.location && state.location !== newLocation;

			return {
				...state,
				location: newLocation,
				// Clear rawResults too, so a later block/unblock/hydrate can't
				// recompute the visible list from the old city's stale raw search.
				...(locationChanged && { results: [], rawResults: [], lastSearch: null }),
			};
		case ActionType.SetCoords:
			return {
				...state,
				currentCoords: action.payload.coords,
			};
		case ActionType.SetResults:
			// Store the raw set (incl. blocked, for counts) and the visible set.
			const rawResults = action.payload.results;
			return {
				...state,
				rawResults,
				results: computeVisibleResults(rawResults, state.filters, state.blocked, state.dealbreakerCategoryIds),
			};
		case ActionType.SetLastSearch:
			return {
				...state,
				lastSearch: action.payload.lastSearch,
			};
		case ActionType.SetShowFilter:
			return {
				...state,
				showFilter: action.payload.showFilter,
			};
		case ActionType.AddFavorite:
			// De-dupe by businessId, upsert and refresh addedAt
			const existingFavorites = state.favorites.filter(f => f.id !== action.payload.favorite.id);
			return {
				...state,
				favorites: [...existingFavorites, action.payload.favorite],
			};
		case ActionType.RemoveFavorite:
			return {
				...state,
				favorites: state.favorites.filter(f => f.id !== action.payload.businessId),
			};
		case ActionType.HydrateFavorites:
			return {
				...state,
				favorites: action.payload.favorites,
			};
		case ActionType.AddBlocked: {
			// De-dupe by businessId, upsert and refresh addedAt
			const existingBlocked = state.blocked.filter(b => b.id !== action.payload.blocked.id);
			const newBlocked = [...existingBlocked, action.payload.blocked];
			return {
				...state,
				blocked: newBlocked,
				// Re-filter so a newly blocked business disappears from the list now.
				results: computeVisibleResults(state.rawResults, state.filters, newBlocked, state.dealbreakerCategoryIds),
			};
		}
		case ActionType.RemoveBlocked: {
			const newBlocked = state.blocked.filter(b => b.id !== action.payload.businessId);
			return {
				...state,
				blocked: newBlocked,
				// Unblocking brings it back into the visible list.
				results: computeVisibleResults(state.rawResults, state.filters, newBlocked, state.dealbreakerCategoryIds),
			};
		}
		case ActionType.HydrateBlocked:
			return {
				...state,
				blocked: action.payload.blocked,
				// Persisted blocks may hydrate after results are already set — re-filter
				// so those businesses don't linger visible until the next action.
				results: computeVisibleResults(state.rawResults, state.filters, action.payload.blocked, state.dealbreakerCategoryIds),
			};
		case ActionType.AddHistory:
			// Dedupe by id, then normalize with stable sorting and cap
			const nextHistory = normalizeHistory([
				action.payload.history, 
				...state.history.filter(h => h.id !== action.payload.history.id)
			]);
			if (deepEqual(state.history, nextHistory)) return state;
			return {
				...state,
				history: nextHistory,
			};
		case ActionType.ClearHistory:
			if (state.history.length === 0) return state;
			return {
				...state,
				history: [],
			};
		case ActionType.HydrateHistory:
			const normalizedHistory = normalizeHistory(action.payload.history ?? []);
			if (deepEqual(state.history, normalizedHistory)) return state;
			return {
				...state,
				history: normalizedHistory,
			};
		case ActionType.FillSavedPlaces: {
			const byId = new Map(action.payload.businesses.filter(b => b?.id).map(b => [b.id, b]));
			if (byId.size === 0) return state;
			const favorites = fillSavedItems(state.favorites, byId);
			const blocked = fillSavedItems(state.blocked, byId);
			const history = fillHistory(state.history, byId);
			if (favorites === state.favorites && blocked === state.blocked && history === state.history) return state;
			// Ids are unchanged, so blocked filtering of results doesn't need a recompute.
			return { ...state, favorites, blocked, history };
		}
		case ActionType.AddSpinHistory:
			return {
				...state,
				spinHistory: [action.payload.spin, ...state.spinHistory.slice(0, 9)], // Keep last 10
			};
		case ActionType.SetSelectedBusiness:
			return {
				...state,
				selectedBusiness: action.payload.business,
			};
		case ActionType.ShowBusinessModal:
			return {
				...state,
				isBusinessModalOpen: true,
				businessModalSource: action.payload.source,
			};
		case ActionType.HideBusinessModal:
			return {
				...state,
				isBusinessModalOpen: false,
				businessModalSource: null,
			};
		case ActionType.RequestSpin:
			return {
				...state,
				spinRequestId: state.spinRequestId + 1,
			};
		case ActionType.SetFilters: {
			const newFilters = {
				...state.filters,
				...action.payload.filters,
			};
			// Re-apply filters (and blocked exclusion) to raw results
			const refiltered = computeVisibleResults(state.rawResults, newFilters, state.blocked, state.dealbreakerCategoryIds);
			return {
				...state,
				filters: newFilters,
				results: refiltered,
			};
		}
		case ActionType.ResetFilters: {
			// Re-apply filters (and blocked exclusion) to raw results
			const refiltered = computeVisibleResults(state.rawResults, initialFilters, state.blocked, state.dealbreakerCategoryIds);
			return {
				...state,
				filters: initialFilters,
				results: refiltered,
			};
		}
		case ActionType.HydrateFilters:
			return {
				...state,
				filters: action.payload.filters,
			};
		case ActionType.ToggleCategoryFilter: {
			const alias = action.payload.categoryAlias;
			const isIncluded = state.filters.categoryIds.includes(alias);
			const isExcluded = state.filters.excludedCategoryIds.includes(alias);

			// Three-state cycle: neutral → exclude → include → neutral
			let newCategoryIds = [...state.filters.categoryIds];
			let newExcludedIds = [...state.filters.excludedCategoryIds];

			if (!isIncluded && !isExcluded) {
				// Neutral → Exclude
				newExcludedIds.push(alias);
			} else if (isExcluded) {
				// Exclude → Include
				newExcludedIds = newExcludedIds.filter(id => id !== alias);
				newCategoryIds.push(alias);
			} else {
				// Include → Neutral
				newCategoryIds = newCategoryIds.filter(id => id !== alias);
			}

			const newFilters = {
				...state.filters,
				categoryIds: newCategoryIds,
				excludedCategoryIds: newExcludedIds,
			};

			// Re-apply filters (and blocked exclusion) to raw results immediately
			const refiltered = computeVisibleResults(state.rawResults, newFilters, state.blocked, state.dealbreakerCategoryIds);

			return {
				...state,
				filters: newFilters,
				results: refiltered,
			};
		}
		case ActionType.ToggleDealbreaker: {
			const { alias } = action.payload;
			const newDealbreakers = state.dealbreakerCategoryIds.includes(alias)
				? state.dealbreakerCategoryIds.filter(a => a !== alias)
				: [...state.dealbreakerCategoryIds, alias];
			return {
				...state,
				dealbreakerCategoryIds: newDealbreakers,
				results: computeVisibleResults(state.rawResults, state.filters, state.blocked, newDealbreakers),
			};
		}
		case ActionType.HydrateDealbreakers:
			return {
				...state,
				dealbreakerCategoryIds: action.payload.aliases,
				results: computeVisibleResults(state.rawResults, state.filters, state.blocked, action.payload.aliases),
			};
		default:
			return state;
	}
}

// helper functions to simplify the caller
export const setCategories = (categories: CategoryProps[]): SetCategories => ({
	type: ActionType.SetCategories,
	payload: { categories },
});

export const setDetail = (detail: BusinessProps): SetDetail => ({
	type: ActionType.SetDetail,
	payload: { detail },
});

export const setFilter = (filter: Filter): SetFilter => ({
	type: ActionType.SetFilter,
	payload: { filter },
});

export const setLocation = (location: string): SetLocation => ({
	type: ActionType.SetLocation,
	payload: { location },
});

export const setCoords = (coords: LocationObjectCoords | null): SetCoords => ({
	type: ActionType.SetCoords,
	payload: { coords },
});

export const setResults = (results: BusinessProps[]): SetResults => ({
	type: ActionType.SetResults,
	payload: { results },
});

export const setLastSearch = (lastSearch: LastSearch | null): SetLastSearch => ({
	type: ActionType.SetLastSearch,
	payload: { lastSearch },
});

export const setShowFilter = (showFilter: boolean): SetShowFilter => ({
	type: ActionType.SetShowFilter,
	payload: { showFilter },
});

export const addFavorite = (favorite: FavoriteItem): AddFavorite => ({
	type: ActionType.AddFavorite,
	payload: { favorite },
});

export const removeFavorite = (businessId: string): RemoveFavorite => ({
	type: ActionType.RemoveFavorite,
	payload: { businessId },
});

export const hydrateFavorites = (favorites: FavoriteItem[]): HydrateFavorites => ({
	type: ActionType.HydrateFavorites,
	payload: { favorites },
});

export const addBlocked = (blocked: FavoriteItem): AddBlocked => ({
	type: ActionType.AddBlocked,
	payload: { blocked },
});

export const removeBlocked = (businessId: string): RemoveBlocked => ({
	type: ActionType.RemoveBlocked,
	payload: { businessId },
});

export const hydrateBlocked = (blocked: FavoriteItem[]): HydrateBlocked => ({
	type: ActionType.HydrateBlocked,
	payload: { blocked },
});

export const addHistory = (history: HistoryItem): AddHistory => ({
	type: ActionType.AddHistory,
	payload: { history },
});

export const clearHistory = (): ClearHistory => ({
	type: ActionType.ClearHistory,
});

export const hydrateHistory = (history: HistoryItem[]): HydrateHistory => ({
	type: ActionType.HydrateHistory,
	payload: { history },
});

export const fillSavedPlaces = (businesses: BusinessProps[]): FillSavedPlaces => ({
	type: ActionType.FillSavedPlaces,
	payload: { businesses },
});

export const addSpinHistory = (spin: SpinHistory): AddSpinHistory => ({
	type: ActionType.AddSpinHistory,
	payload: { spin },
});

export const setSelectedBusiness = (business: YelpBusiness | null): SetSelectedBusiness => ({
	type: ActionType.SetSelectedBusiness,
	payload: { business },
});

export const showBusinessModal = (source: 'spin' | null = null): ShowBusinessModal => ({
	type: ActionType.ShowBusinessModal,
	payload: { source },
});

export const hideBusinessModal = (): HideBusinessModal => ({
	type: ActionType.HideBusinessModal,
});

export const requestSpin = (): RequestSpin => ({
	type: ActionType.RequestSpin,
});

export const setFilters = (filters: Partial<Filters>): SetFilters => ({
	type: ActionType.SetFilters,
	payload: { filters },
});

export const resetFilters = (): ResetFilters => ({
	type: ActionType.ResetFilters,
});

export const hydrateFilters = (filters: Filters): HydrateFilters => ({
	type: ActionType.HydrateFilters,
	payload: { filters },
});

export const toggleCategoryFilter = (categoryAlias: string): ToggleCategoryFilter => ({
	type: ActionType.ToggleCategoryFilter,
	payload: { categoryAlias },
});

export const toggleDealbreaker = (alias: string): ToggleDealbreaker => ({
	type: ActionType.ToggleDealbreaker,
	payload: { alias },
});

export const hydrateDealbreakers = (aliases: string[]): HydrateDealbreakers => ({
	type: ActionType.HydrateDealbreakers,
	payload: { aliases },
});
