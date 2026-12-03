import { CategoryProps, BusinessProps } from "../hooks/useResults";
import { Filter, Filters, SpinHistory, LastSearch } from "./state";
import { YelpBusiness } from "../types/yelp";
import { FavoriteItem, HistoryItem } from "../types/favorites";
import { LocationObjectCoords } from "expo-location";

export enum ActionType {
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
}

// String constants as requested
export const SET_SELECTED_BUSINESS = 'SET_SELECTED_BUSINESS' as const;
export const SHOW_BUSINESS_MODAL = 'SHOW_BUSINESS_MODAL' as const;
export const HIDE_BUSINESS_MODAL = 'HIDE_BUSINESS_MODAL' as const;

export interface SetCategories {
	type: ActionType.SetCategories;
	payload: { categories: CategoryProps[] }
}

export interface SetDetail {
	type: ActionType.SetDetail;
	payload: { detail: BusinessProps };
}

export interface SetFilter {
	type: ActionType.SetFilter;
	payload: { filter: Filter }
}

export interface SetLocation {
	type: ActionType.SetLocation;
	payload: { location: string };
}

export interface SetCoords {
	type: ActionType.SetCoords;
	payload: { coords: LocationObjectCoords | null };
}

export interface SetResults {
	type: ActionType.SetResults;
	payload: { results: BusinessProps[] };
}

export interface SetLastSearch {
	type: ActionType.SetLastSearch;
	payload: { lastSearch: LastSearch | null };
}

export interface SetShowFilter {
	type: ActionType.SetShowFilter;
	payload: { showFilter: boolean; };
}

export interface AddFavorite {
	type: ActionType.AddFavorite;
	payload: { favorite: FavoriteItem };
}

export interface RemoveFavorite {
	type: ActionType.RemoveFavorite;
	payload: { businessId: string };
}

export interface HydrateFavorites {
	type: ActionType.HydrateFavorites;
	payload: { favorites: FavoriteItem[] };
}

export interface AddBlocked {
	type: ActionType.AddBlocked;
	payload: { blocked: FavoriteItem };
}

export interface RemoveBlocked {
	type: ActionType.RemoveBlocked;
	payload: { businessId: string };
}

export interface HydrateBlocked {
	type: ActionType.HydrateBlocked;
	payload: { blocked: FavoriteItem[] };
}

export interface AddHistory {
	type: ActionType.AddHistory;
	payload: { history: HistoryItem };
}

export interface ClearHistory {
	type: ActionType.ClearHistory;
}

export interface HydrateHistory {
	type: ActionType.HydrateHistory;
	payload: { history: HistoryItem[] };
}

// Reloaded details for ID-only saved entries (favorites, blocked, history).
// In-memory only: persistence strips them again (utils/savedPlaces).
export interface FillSavedPlaces {
	type: ActionType.FillSavedPlaces;
	payload: { businesses: BusinessProps[] };
}

export interface AddSpinHistory {
	type: ActionType.AddSpinHistory;
	payload: { spin: SpinHistory };
}

export interface SetSelectedBusiness {
	type: ActionType.SetSelectedBusiness;
	payload: { business: YelpBusiness | null };
}

export interface ShowBusinessModal {
	type: ActionType.ShowBusinessModal;
	payload: { source: 'spin' | null };
}

export interface HideBusinessModal {
	type: ActionType.HideBusinessModal;
}

export interface RequestSpin {
	type: ActionType.RequestSpin;
}

export interface SetFilters {
	type: ActionType.SetFilters;
	payload: { filters: Partial<Filters> };
}

export interface ResetFilters {
	type: ActionType.ResetFilters;
}

export interface HydrateFilters {
	type: ActionType.HydrateFilters;
	payload: { filters: Filters };
}

export interface ToggleCategoryFilter {
	type: ActionType.ToggleCategoryFilter;
	payload: { categoryAlias: string };
}

export interface ToggleDealbreaker {
	type: ActionType.ToggleDealbreaker;
	payload: { alias: string };
}

export interface HydrateDealbreakers {
	type: ActionType.HydrateDealbreakers;
	payload: { aliases: string[] };
}

export type AppActions = SetCategories | SetDetail | SetFilter | SetFilters | ResetFilters | HydrateFilters | SetLocation | SetCoords | SetResults | SetShowFilter | AddFavorite | RemoveFavorite | HydrateFavorites | AddBlocked | RemoveBlocked | HydrateBlocked | AddHistory | ClearHistory | HydrateHistory | AddSpinHistory | SetSelectedBusiness | ShowBusinessModal | HideBusinessModal | ToggleCategoryFilter | ToggleDealbreaker | HydrateDealbreakers | SetLastSearch | RequestSpin | FillSavedPlaces;
