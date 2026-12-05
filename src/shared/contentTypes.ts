import type { GameSummary, GameVariantSummary } from './catalogTypes';
import type { ContributionReviewStatus, FlowStage, RuleCategory } from './ruleTypes';
import type { RuleLink } from './ruleLinks';

export interface TagSummary {
  id: string;
  slug: string;
  name: string;
  usageCount?: number;
  isPublic?: boolean;
  updatedAt?: number;
  description?: string;
  aliases?: string[];
  categoryHints?: RuleCategory[];
  detectionKeywords?: string[];
  unresolved?: boolean;
}

export interface TagSelection {
  id?: string;
  name: string;
  unresolved?: boolean;
}

export interface PublicTagCatalogChange {
  tagId: string;
  catalogVersion: number;
  deleted: boolean;
  tag?: TagSummary;
}

export interface PublicTagCatalogPayload {
  tags: TagSummary[];
  throughVersion: number;
}

export interface PublicTagCatalogChangesPayload {
  changes: PublicTagCatalogChange[];
  throughVersion: number;
  hasMore: boolean;
}

export interface RuleCard {
  id: string;
  gameId: string;
  statement: string;
  ruleLinks?: RuleLink[];
  commonMistake?: string;
  details?: string;
  flowStage?: FlowStage | null;
  categories?: RuleCategory[];
  playerCounts?: number[];
  editionNotes?: string[];
  editionNote?: string;
  sourceLabel?: string;
  sourceUrl?: string;
  sourceLinks: Array<{ label?: string; url: string }>;
  status: 'draft' | 'published' | 'hidden';
  createdBy?: string;
  createdByNickname?: string;
  editedByNicknames?: string[];
  reviewStatus?: ContributionReviewStatus;
  reviewedByNickname?: string;
  reviewedAt?: number;
  createdAt?: number;
  updatedAt?: number;
  importanceCount?: number;
  tagIds?: string[];
  tags: TagSummary[];
}

export interface RuleRevision {
  id: string;
  reason: string;
  createdAt: number;
  /** Admins only, like other account information. */
  editorEmail?: string;
  editorNickname?: string;
  previousStatement: string;
}

/** Who submitted a rule, shown to admins even when the account keeps its nickname private. */
export interface RuleContributor {
  id: string;
  maskedEmail: string;
  nickname?: string;
  deleted: boolean;
}

export interface GameDetail extends GameSummary {
  aliases: string[];
  rules: RuleCard[];
  variants?: GameVariantSummary[];
  externalResources?: GameExternalResource[];
}

export const GAME_EXTERNAL_RESOURCE_CATEGORIES = ['teaching', 'help_card', 'faq'] as const;

export type GameExternalResourceCategory = (typeof GAME_EXTERNAL_RESOURCE_CATEGORIES)[number];

export const MAX_UNCERTAIN_RULES_PER_RECORD = 20;

/** 不確定的桌遊規則: a rules question with no known answer yet. `checkedAt` null means not looked up yet. */
export interface UncertainRule {
  id: string;
  gameId: string;
  question: string;
  /** How the table played it for now. */
  tableRuling?: string;
  /** The same optional settings a recorded rule takes. */
  details?: string;
  categories?: RuleCategory[];
  playerCounts?: number[];
  editionNotes?: string[];
  /** When it was last looked up and nothing was found. */
  checkedAt: number | null;
  createdAt: number;
  updatedAt: number;
  reviewStatus?: ContributionReviewStatus;
  canEdit?: boolean;
  canReview?: boolean;
  canWithdraw?: boolean;
  canDelete?: boolean;
}

export interface UncertainRuleOption {
  id: string;
  statement: string;
  archived: boolean;
  voteCount: number;
}

export const UNCERTAIN_OPTION_LIMIT = 12;

export interface RecentUncertainQuestion {
  id: string;
  gameSlug: string;
  gameName: string;
  question: string;
  createdAt: number;
  addedCount?: number;
}

/** A viewed game on the home rail: its newest questions, up to three, and how many it has in all. */
export interface FeaturedUncertainGame {
  gameId: string;
  gameSlug: string;
  gameName: string;
  gameEnglishName?: string;
  questionCount: number;
  questions: UncertainRule[];
}

export interface UncertainHomeQuestions {
  questions: RecentUncertainQuestion[];
  featured?: FeaturedUncertainGame[];
}

export interface UncertainRulePoll {
  options: UncertainRuleOption[];
  myOptionId: string | null;
  canAddOption: boolean;
  canManage: boolean;
}

export interface UncertainRuleVoteResult {
  myOptionId: string | null;
  counts: Array<Pick<UncertainRuleOption, 'id' | 'voteCount'>>;
}

/** One game's uncertain rules, counted for the game list (admin-only). */
export interface UncertainGameSummary {
  gameId: string;
  slug: string;
  displayName: string;
  englishName: string | null;
  uncertainCount: number;
  /** Those not yet looked up on BGG. */
  uncheckedCount: number;
  latestUpdatedAt: number;
}

export interface GameExternalResource {
  id: string;
  gameId: string;
  name: string;
  category: GameExternalResourceCategory;
  url: string;
  /** The editor who added it; only they or an admin may delete it. */
  createdBy?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HomePayload {
  generatedAt: number;
  /** moreRuleIds: the game's next newest rules, for the phone's rule window. */
  featured: { gameSlug: string; gameName: string; gameEnglishName?: string; ruleId: string; moreRuleIds?: string[]; publishedRuleCount?: number }[];
  featuredRules: Array<RuleCard & { gameName: string; gameSlug: string }>;
  recentRules: Array<RuleCard & { gameName: string; gameSlug: string }>;
  popularGames: GameSummary[];
  popularGameIds?: string[];
  /** One per game, aligned with recentRuleIds: the game's newest rule and that Taiwan day's count. */
  recentRuleIds?: string[];
  recentGames?: HomeRecentGame[];
  featuredRuleIds?: string[];
}

export interface HomeRecentGame {
  ruleId: string;
  /** YYYY-MM-DD in Taiwan time. */
  addedOn: string;
  addedCount: number;
}

export interface HomeIDPayload {
  generatedAt: number;
  popularGameIds: string[];
  recentRuleIds: string[];
  featuredRuleIds: string[];
}
