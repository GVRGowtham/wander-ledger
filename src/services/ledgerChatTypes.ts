import { ExpenseCategory } from '../types/models';

export type RichQueryIntent =
  | 'geography'
  | 'trips_overview'
  | 'payment_breakdown'
  | 'spend_total'
  | 'budget_check'
  | 'daily_average'
  | 'day_breakdown'
  | 'category_compare'
  | 'threshold_filter'
  | 'superlative'
  | 'trip_compare'
  | 'receipt_search'
  | 'stays'
  | 'flights_distance'
  | 'memories'
  | 'summary'
  | 'plan_places'
  | 'packing_status'
  | 'transport_telemetry'
  | 'vault_info'
  | 'fx_convert'
  | 'trip_caption'
  | 'open_qa';

/**
 * Controls what compact visual attachment (if any) renders below the assistant's
 * conversational reply so chat bubbles stay clean, chat-first, and strictly relevant.
 */
export type AnswerDisplayMode =
  | 'text_only'
  | 'geo_chips'
  | 'matched_items'
  | 'compact_spend';

export interface LedgerConversationContext {
  activeTripIds: string[];
  activeCountries: string[];
  activeYear: string | null;
  activeMonth: number | null; // 1..12
  includeCategories: ExpenseCategory[];
  excludeCategories: ExpenseCategory[];
  paymentMethod?: string | null;
  minAmountHome: number | null;
  maxAmountHome: number | null;
  lastIntent: RichQueryIntent | null;
  lastSearchText: string | null;
  lastToolSummary: string | null;
}

export const EMPTY_CONVERSATION_CONTEXT: LedgerConversationContext = {
  activeTripIds: [],
  activeCountries: [],
  activeYear: null,
  activeMonth: null,
  includeCategories: [],
  excludeCategories: [],
  paymentMethod: null,
  minAmountHome: null,
  maxAmountHome: null,
  lastIntent: null,
  lastSearchText: null,
  lastToolSummary: null,
};

export interface LedgerQueryPlan {
  intent: RichQueryIntent;
  tripIds: string[];
  year: string | null;
  month: number | null;
  includeCategories: ExpenseCategory[];
  excludeCategories: ExpenseCategory[];
  paymentMethod?: string | null;
  minAmountHome: number | null;
  maxAmountHome: number | null;
  direction: 'highest' | 'lowest';
  perDay: boolean;
  searchText: string | null;
  isFollowUp: boolean;
}

export interface RecentChatTurn {
  role: 'user' | 'assistant';
  text: string;
}
