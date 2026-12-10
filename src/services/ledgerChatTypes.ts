import { ExpenseCategory } from '../types/models';

export type RichQueryIntent =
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
  | 'open_qa';

export interface LedgerConversationContext {
  activeTripIds: string[];
  activeYear: string | null;
  activeMonth: number | null; // 1..12
  includeCategories: ExpenseCategory[];
  excludeCategories: ExpenseCategory[];
  minAmountHome: number | null;
  maxAmountHome: number | null;
  lastIntent: RichQueryIntent | null;
  lastSearchText: string | null;
}

export const EMPTY_CONVERSATION_CONTEXT: LedgerConversationContext = {
  activeTripIds: [],
  activeYear: null,
  activeMonth: null,
  includeCategories: [],
  excludeCategories: [],
  minAmountHome: null,
  maxAmountHome: null,
  lastIntent: null,
  lastSearchText: null,
};

export interface LedgerQueryPlan {
  intent: RichQueryIntent;
  tripIds: string[];
  year: string | null;
  month: number | null;
  includeCategories: ExpenseCategory[];
  excludeCategories: ExpenseCategory[];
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
