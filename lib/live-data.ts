import { isAuthorDeletedFirstPost, reviewedDeletedTopicSource } from './forum-first-post.js';
import { reviewedProposalWithdrawal } from './proposal-withdrawals.js';
import {
  dataset as fallbackDataset,
  getDiscussionStageDetail,
  isProposalProgressUpdate,
  normalizeProjectType,
  type Proposal,
  type ProposalDataset,
  type ProposalOverview,
  type ProposalStatusTag,
  type ProposalVoting,
} from '@/lib/proposals';
import {
  completionEvidenceByProposalId,
  invalidVotingProposalIds,
  voteEvidenceByProposalId,
} from '@/lib/status-evidence';
import { applyProposalObjectiveOverride, applyProposalMilestoneCorrections, proposalOverridesById } from '@/lib/proposal-overrides';
import { mergeLiveTopicEnrichment } from '@/lib/live-data-enrichment';
import { translateMissingProposalOverview } from '@/lib/proposal-translation';
import { applyPersistedMilestoneTranslations, translateMissingProposalMilestones } from '@/lib/proposal-milestone-translation';
import { applyPersistedTitleTranslation, translateMissingProposalTitle } from '@/lib/proposal-title-translation';
import { translateMissingProposalUpdates } from '@/lib/proposal-update-translation';
import {
  extractMilestoneBudget,
  kickoffPaymentMarker,
  extractProposalBudget as extractBudget,
  extractProposalObjective,
} from '@/lib/digest-activity';
import { cleanProposalTitle as cleanTitle, looksLikeProposal } from './proposal-title.js';
import { mergeVoteSnapshots, resolveVoteLifecycle } from './metaforo-voting';
import { executionStatusTags } from './proposal-lifecycle';
import { structuredMilestoneRow } from './proposal-milestone-table';
import savedVotes from '../data/votes.generated.json';
import { PublicSourceError, resolveDetailSource, type ProjectReadResult } from './live-project-result';
import { isManualProposalUpdate, selectForumProgressUpdates } from './proposal-update-title';

const categoryEndpoint = '/live/nervos/category';
const fundedTopicEndpoint = '/live/nervos/topic/7793';
const topicEndpoint = (id: string) => `/live/nervos/topic/${encodeURIComponent(id)}`;
const balanceEndpoint = '/live/ckb/dao-balance';
const forumBase = 'https://talk.nervos.org';
const daoAddressUrl = 'https://explorer.nervos.org/address/ckb1qyqnrg4jfx82g29l44q6d93jnrm5ytcp0d8sjfev2q';

type CategoryTopic = {
  id: number;
  slug: string;
  title: string;
  excerpt?: string;
  closed?: boolean;
  created_at: string;
  last_posted_at?: string;
  bumped_at?: string;
  tags?: Proposal['tags'];
  like_count?: number;
  op_like_count?: number;
  reply_count?: number;
  posts_count?: number;
  views?: number;
  posters?: Array<{ user_id?: number }>;
};

type CategoryResponse = {
  users?: Array<{ id: number; username: string }>;
  topic_list?: { topics?: CategoryTopic[]; more_topics_url?: string | null };
};

type TopicPost = {
  post_number: number;
  username: string;
  created_at?: string;
  updated_at?: string;
  cooked?: string;
  user_deleted?: boolean;
  like_count?: number;
  actions_summary?: Array<{ id: number; count?: number }>;
  reactions?: Array<{ id: string; count: number }>;
};

type TopicResponse = {
  id?: number;
  slug?: string;
  title?: string;
  posts_count?: number;
  reply_count?: number;
  views?: number;
  like_count?: number;
  op_like_count?: number;
  highest_post_number?: number;
  last_posted_at?: string;
  post_stream?: { posts?: TopicPost[] };
};

type FundedEntry = { id: string; budgetLabel: string | null; note: string };

export type LiveDataState = 'loading' | 'live' | 'fallback';

let datasetPromise: Promise<ProposalDataset> | null = null;
let datasetExpiresAt = 0;
let liveVotes: Record<string, ProposalVoting> = savedVotes.votes as Record<string, ProposalVoting>;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(15_000), cache: 'no-store' });
  if (!response.ok) throw new PublicSourceError(response.status, response.statusText);
  return response.json() as Promise<T>;
}

function decodeEntities(input = '') {
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.innerHTML = input;
    return textarea.value;
  }
  return input
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

export function stripHtml(input = '') {
  return decodeEntities(
    input
      .replace(/<br\s*\/?\s*>/gi, ' ')
      .replace(/<\/p>/gi, ' ')
      .replace(/<\/h\d>/gi, ' ')
      .replace(/<\/li>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function classify(title: string, tags: Proposal['tags'] = []) {
  const tagText = tags.map((tag) => (typeof tag === 'string' ? tag : tag.name ?? tag.slug ?? '')).join(' ');
  const haystack = `${title} ${tagText}`.toLowerCase();
  if (/rule|governance|dao v|规则|治理/.test(haystack)) return 'Governance';
  if (/content|media|campaign|talk show|translation|community|meetup|ama/.test(haystack)) return 'Community & Content';
  if (/fiber|bridge|light client|node|wallet|appchain|infrastructure|sdk|protocol/.test(haystack)) return 'Infrastructure';
  if (/art|nft|game|creator|studio/.test(haystack)) return 'Apps';
  return 'Ecosystem';
}

function extractLinks(html = '') {
  return [...html.matchAll(/href=["']([^"']+)["']/gi)]
    .map((match) => decodeEntities(match[1]))
    .map((url) => (url.startsWith('/') ? `${forumBase}${url}` : url))
    .filter((url) => /^https?:\/\//.test(url));
}

function sameUsername(left: string, right: string) {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

function canonicalUpdateUrl(value: string) {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname.replace(/\/$/, '')}`;
  } catch {
    return value;
  }
}

async function loadAllTopicPosts(id: string, detail: TopicResponse) {
  const initialPosts = detail.post_stream?.posts ?? [];
  const highestPostNumber = detail.highest_post_number ?? detail.posts_count ?? initialPosts.at(-1)?.post_number ?? 1;
  const loadedNumbers = new Set(initialPosts.map((post) => post.post_number));
  const anchors: number[] = [];
  for (let postNumber = 21; postNumber <= highestPostNumber; postNumber += 20) {
    if (!loadedNumbers.has(postNumber)) anchors.push(postNumber);
  }
  if (!loadedNumbers.has(highestPostNumber)) anchors.push(highestPostNumber);
  if (!anchors.length) return initialPosts;

  const windows = await Promise.all(
    [...new Set(anchors)].map((postNumber) =>
      fetchJson<TopicResponse>(`${topicEndpoint(id)}?post_number=${postNumber}`)
        .then((topic) => topic.post_stream?.posts ?? [])
        .catch(() => []),
    ),
  );
  return [...new Map([...initialPosts, ...windows.flat()].map((post) => [post.post_number, post])).values()]
    .sort((a, b) => a.post_number - b.post_number);
}

function votingSourceLabel(voting: ProposalVoting) {
  if (/talk\.nervos\.org\/.*\/8973\/70/.test(voting.url)) return 'DAO committee corrected vote result';
  return /talk\.nervos\.org\//.test(voting.url)
    ? 'Nervos Talk vote result verification'
    : 'Metaforo voting page';
}

function firstPostLikeCount(post: TopicPost | undefined, topic: TopicResponse) {
  const heartReaction = post?.reactions?.find((reaction) => reaction.id === 'heart')?.count;
  const likeAction = post?.actions_summary?.find((action) => action.id === 2)?.count;
  return heartReaction ?? likeAction ?? topic.op_like_count ?? post?.like_count ?? null;
}

function buildVoting(id: string, discovered: ProposalVoting | null): ProposalVoting | null {
  if (invalidVotingProposalIds.has(id) || proposalOverridesById[id]?.votingPageNotFound) return null;
  const evidence = voteEvidenceByProposalId[id];
  return resolveVoteLifecycle(evidence?.closed ? evidence : liveVotes[id] ?? evidence ?? discovered);
}

function statusTagsFor(
  id: string,
  proposal: Pick<Proposal, 'createdAt' | 'discussion' | 'funded' | 'status' | 'statusTags'>,
  voting: ProposalVoting | null,
  now = new Date(),
): ProposalStatusTag[] {
  return executionStatusTags(baseStatusTagsFor(id, proposal, voting, now), voting?.status === 'approved');
}

function baseStatusTagsFor(
  id: string,
  proposal: Pick<Proposal, 'createdAt' | 'discussion' | 'funded' | 'status' | 'statusTags'>,
  voting: ProposalVoting | null,
  now = new Date(),
): ProposalStatusTag[] {
  if (reviewedProposalWithdrawal(id, now.getTime())) return ['ended'];
  if (voting?.status === 'active') return ['voting'];
  if (voting?.status === 'rejected') return ['vote-failed', 'ended'];
  const overriddenTags = proposalOverridesById[id]?.statusTags;
  if (overriddenTags?.length) return overriddenTags;
  if (completionEvidenceByProposalId[id]) return proposal.funded ? ['vote-passed', 'completed'] : ['completed', 'ended'];
  if (proposal.status === 'paused') {
    return voting?.status === 'approved' || proposal.funded ? ['vote-passed', 'ended'] : ['ended'];
  }
  if (proposal.statusTags?.includes('completed')) return proposal.statusTags;
  if (proposal.statusTags?.includes('ended')) return proposal.statusTags;
  if (voting?.status === 'approved') return ['vote-passed', 'executing'];
  if (proposal.funded) return ['vote-passed', 'executing'];
  // A link is not evidence that a vote is still open. Unknown results carry
  // no voting label rather than recycling a stale "voting" state.
  if (voting?.status === 'unknown') return [];

  const discussionEndsAt = new Date(proposal.createdAt).getTime() + 7 * 24 * 60 * 60 * 1000;
  if ((proposal.discussion.likes ?? 0) < 30 && now.getTime() > discussionEndsAt) return ['ended'];
  return ['discussion'];
}

function primaryStatus(tags: ProposalStatusTag[]) {
  return tags.at(-1) ?? 'discussion';
}

function statusReasonZh(tags: ProposalStatusTag[], proposal: Pick<Proposal, 'createdAt'> & { id?: string }) {
  const withdrawal = reviewedProposalWithdrawal(proposal.id);
  if (withdrawal) return withdrawal.noteZh;
  if (tags.includes('completed')) return '公开交付报告或里程碑证据表明提案承诺的工作已经全部完成。';
  if (tags.includes('vote-failed')) return 'Metaforo 结果显示提案未达到通过比例或法定票数要求，投票未通过。';
  if (tags.includes('executing')) return '提案已通过投票，目前仍处于执行阶段，尚无完成或终止记录。';
  if (tags.includes('voting')) return '投票正在进行，最终结果尚未确定。';
  if (tags.includes('vote-passed')) return 'Metaforo 结果显示提案投票通过。';
  if (tags.includes('ended')) return '提案首帖未在 7 天内达到 30 个赞，或公开证据表明项目已终止、退款或结束。';
  return getDiscussionStageDetail(proposal, 'zh', true);
}

function trimMilestoneDescription(input: string, maxLength = 520, sentenceLimit = 4) {
  const normalized = input.replace(/\s+/g, ' ').trim();
  const sentences = normalized.split(/(?<=[.!?。！？])\s+(?=[A-Z\u4e00-\u9fff])/g);
  const selected = sentences
    .filter((sentence) => sentence.trim().length > 20)
    .slice(0, sentenceLimit)
    .join(' ')
    .trim();
  const value = selected || normalized;
  return value.length > maxLength ? `${value.slice(0, maxLength).trim()}…` : value;
}

function structuredTableRow(element: Element) {
  if (element.tagName !== 'TR') return null;
  const table = element.closest('table');
  if (!table) return null;
  return structuredMilestoneRow(
    [...table.querySelectorAll('thead th')].map(node => node.textContent ?? ''),
    [...element.querySelectorAll(':scope > th, :scope > td')].map(node => node.textContent ?? ''),
  );
}

function inReferenceSection(element: Element) {
  const headings = [...element.ownerDocument.querySelectorAll('h1, h2, h3, h4, h5, h6')];
  const preceding = headings.filter(heading => Boolean(heading.compareDocumentPosition(element) & 4)).at(-1);
  return /^(?:supporting links|links|references|参考链接|参考资料)\s*[:：]?$/i.test(preceding?.textContent?.trim() ?? '');
}

function milestoneMarker(element: Element) {
  if (inReferenceSection(element)) return null;
  const structured = structuredTableRow(element);
  if (structured) return structured;
  const raw = element.tagName === 'TR'
    ? element.querySelector('th, td')?.textContent ?? ''
    : element.textContent ?? '';
  const text = raw.replace(/\s+/g, ' ').trim();
  if (element.tagName === 'TR') {
    const kickoff = kickoffPaymentMarker(text, tableBudgetCell(element), tableTimelineCell(element));
    if (kickoff) return kickoff;
  }
  if (/^(?:initial funding|initial payment|资助启动|初始资金|首笔拨款)\b/i.test(text)) {
    return { key: 'initial', title: text.slice(0, 180) };
  }
  const english = text.match(/^(?:milestone|phase|stage)\s*(?:#\s*)?(\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  const abbreviated = text.match(/^m\s*(\d+)\s*[:：.\-–—]/i);
  const chineseMilestone = text.match(/^里程碑\s*([\d一二三四五六七八九十]+)\s*[:：.\-–—]?/);
  const chineseStage = text.match(/^第?\s*([\d一二三四五六七八九十]+)\s*阶段\s*[:：.\-–—]?/);
  const match = english ?? abbreviated ?? chineseMilestone ?? chineseStage;
  if (!match) return null;
  const words: Record<string, string> = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10' };
  const token = match[1].toLowerCase();
  return { key: words[token] ?? token, title: text.slice(0, 180) };
}

function elementPieces(element: Element) {
  if (element.matches('ul, ol')) {
    return [...element.querySelectorAll(':scope > li')]
      .map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter(Boolean);
  }
  if (element.tagName === 'TR') {
    return [...element.querySelectorAll(':scope > th, :scope > td')]
      .slice(1)
      .map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter(Boolean);
  }
  const value = element.textContent?.replace(/\s+/g, ' ').trim();
  return value ? [value] : [];
}

function tableBudgetCell(element: Element) {
  if (element.tagName !== 'TR') return '';
  const table = element.closest('table');
  if (!table) return '';
  const headers = [...table.querySelectorAll('thead th')]
    .map((header) => header.textContent?.replace(/\s+/g, ' ').trim() ?? '');
  const budgetIndex = headers.findIndex((header) => /^(?:budget|amount|payment|预算|金额|支付)$/i.test(header));
  if (budgetIndex < 0) return '';
  const cells = [...element.querySelectorAll(':scope > th, :scope > td')];
  return cells[budgetIndex]?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function tableTimelineCell(element: Element) {
  const table = element.closest('table');
  if (!table) return '';
  const headers = [...table.querySelectorAll('thead th')].map((node) => node.textContent?.trim() ?? '');
  const index = headers.findIndex((header) => /^(?:timeline|eta|time|时间|时间表|预计时间)$/i.test(header));
  return index < 0 ? '' : element.querySelectorAll(':scope > th, :scope > td')[index]?.textContent?.trim() ?? '';
}

function parseProposalOverview(cooked: string, fallbackSummary: string): ProposalOverview {
  const objective = extractProposalObjective(cooked, fallbackSummary);
  if (typeof DOMParser === 'undefined') return { objective, milestones: [] };
  const doc = new DOMParser().parseFromString(cooked, 'text/html');

  const candidates = [...doc.querySelectorAll('h2, h3, h4, h5, h6, p, tr, li')]
    .map((element, order) => ({ element, order, marker: milestoneMarker(element) }))
    .filter((candidate): candidate is { element: Element; order: number; marker: { key: string; title: string } } => Boolean(candidate.marker));
  const milestonesByKey = new Map<string, ProposalOverview['milestones'][number] & {
    order: number;
    score: number;
    budgetConfidence: number;
  }>();
  for (const candidate of candidates) {
    const structured = structuredTableRow(candidate.element);
    if (structured) {
      const table = candidate.element.closest('table')!;
      const wrapper = table.closest('.md-table') ?? table;
      const before = wrapper.previousElementSibling;
      const after = wrapper.nextElementSibling;
      // Retain explicit payment conditions without converting a shared payment
      // schedule or hardware cost into a per-stage budget.
      const terms = structured.key === 'kickoff' ? [before, after]
        .filter(node => node?.tagName === 'P')
        .map(node => node!.textContent?.replace(/\s+/g, ' ').trim() ?? '')
        .filter(text => /payment/i.test(text) && /(?:public report|committee|approval)/i.test(text)) : [];
      milestonesByKey.set(structured.key, {
        title: structured.title,
        description: [structured.description, ...terms].join(' '),
        budget: extractMilestoneBudget('', [], tableBudgetCell(candidate.element)).value,
        eta: structured.eta,
        order: candidate.order,
        score: structured.description.length,
        budgetConfidence: tableBudgetCell(candidate.element) ? 4 : 0,
      });
      continue;
    }
    const pieces: string[] = [];
    if (candidate.element.tagName === 'TR') pieces.push(...elementPieces(candidate.element));
    if (candidate.marker.key === 'kickoff') {
      const table = candidate.element.closest('table');
      const introduction = (table?.closest('.md-table') ?? table)?.previousElementSibling;
      const terms = introduction?.tagName === 'P' ? introduction.textContent?.replace(/\s+/g, ' ').trim() ?? '' : '';
      // Keep the actual payment/report terms with the table's startup row.
      if (/each payment.*public progress report/i.test(terms)) pieces.push(terms);
    }
    let sibling = candidate.element.nextElementSibling;
    while (sibling && pieces.join(' ').length < 1800) {
      if (milestoneMarker(sibling)) break;
      if (/^H[1-3]$/.test(sibling.tagName)) break;
      const text = sibling.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      if (/^(?:cost breakdown|budget breakdown|conclusion|总结|成本明细|预算明细|结论)\b/i.test(text)) break;
      pieces.push(...elementPieces(sibling));
      sibling = sibling.nextElementSibling;
    }
    const block = pieces.join(' ');
    const source = `${candidate.marker.title} ${block}`;
    const budgetEvidence = extractMilestoneBudget(
      candidate.marker.title,
      pieces,
      tableBudgetCell(candidate.element),
    );
    const eta = (candidate.marker.key === 'kickoff' ? tableTimelineCell(candidate.element) : null)
      || (source.match(/(?:ETA|duration|delivery|timeline|预计|周期|交付时间)\s*[:：-]?\s*([^.;。；]{2,80})/i)?.[1]?.trim()
      ?? source.match(/(?:~\s*Month\s*\d+|weeks?\s*\d+(?:\s*[-–]\s*\d+)?|约第\s*\d+\s*个月)/i)?.[0]?.trim()
      ?? null);
    const deliverableSections = [...block.matchAll(/deliverables?\s*[:：]\s*([\s\S]*?)(?=\s+(?:ETA|budget|acceptance criteria|milestone|phase)\s*[:：]|$)/gi)]
      .map((match) => match[1].replace(/\s+/g, ' ').trim())
      .filter((value) => value.length > 18)
      .sort((a, b) => b.length - a.length);
    const descriptionPieces = pieces.filter((piece) =>
      piece.length > 18 && !/^(?:budget|amount|ETA|duration|timeline|payment|预算|金额|周期|交付时间|支付)\s*[:：]/i.test(piece),
    );
    let rawDescription = deliverableSections[0] || descriptionPieces.join('; ') || block || candidate.marker.title;
    const lastDeliverablesLabel = Math.max(rawDescription.toLowerCase().lastIndexOf('deliverables:'), rawDescription.lastIndexOf('交付内容：'));
    if (lastDeliverablesLabel >= 0) {
      rawDescription = rawDescription.slice(lastDeliverablesLabel).replace(/^(?:deliverables?|交付内容)\s*[:：]\s*/i, '');
    }
    const description = candidate.marker.key === 'kickoff'
      ? trimMilestoneDescription(rawDescription, 1_000, Infinity)
      : trimMilestoneDescription(rawDescription.replace(/\bckb1[a-z0-9]{30,}\b/gi, ''));
    const title = candidate.marker.title
      .replace(/\s*[-–—]\s*(?:\d+(?:\.\d+)?%\s+of (?:the )?grant paid|支付\s*\d+(?:\.\d+)?%\s*资金).*$/i, '')
      .slice(0, 180);
    const item = {
      title,
      description,
      budget: budgetEvidence.value,
      eta,
      order: candidate.order,
      score: description.length + pieces.length * 30,
      budgetConfidence: budgetEvidence.confidence,
    };
    const existing = milestonesByKey.get(candidate.marker.key);
    if (!existing) {
      milestonesByKey.set(candidate.marker.key, item);
      continue;
    }
    const strongerBudget = item.budgetConfidence > existing.budgetConfidence
      ? { budget: item.budget, budgetConfidence: item.budgetConfidence }
      : { budget: existing.budget, budgetConfidence: existing.budgetConfidence };
    if (item.score > existing.score + 60) {
      milestonesByKey.set(candidate.marker.key, { ...item, ...strongerBudget });
    } else if (strongerBudget.budgetConfidence > existing.budgetConfidence) {
      milestonesByKey.set(candidate.marker.key, { ...existing, ...strongerBudget });
    }
  }
  const milestones = [...milestonesByKey.values()]
    .sort((a, b) => a.order - b.order)
    .slice(0, 12)
    .map(({ order: _order, score: _score, budgetConfidence: _budgetConfidence, ...milestone }) => milestone);

  return { objective: objective || extractProposalObjective('', fallbackSummary), milestones };
}

function parseFundedTopic(topic: TopicResponse) {
  const firstPost = topic.post_stream?.posts?.[0];
  const cooked = firstPost?.cooked ?? '';
  const text = stripHtml(cooked);
  const entries = new Map<string, FundedEntry>();
  for (const match of cooked.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    const html = match[1];
    const url = extractLinks(html).find((value) => /talk\.nervos\.org\/t\//i.test(value));
    const id = url?.match(/\/(\d+)(?:\/|$)/)?.[1];
    if (!id) continue;
    const itemText = stripHtml(html);
    entries.set(id, { id, budgetLabel: extractBudget(itemText), note: itemText });
  }

  const initial = text.match(/initially allocated\s+([\d,]+)\s*CKB/i)?.[1]?.replaceAll(',', '');
  const forumRemaining = text.match(/remaining balance[\s\S]{0,120}?([\d,]+)\s*CKB/i)?.[1]?.replaceAll(',', '');
  const percent = Number(text.match(/representing\s+([\d.]+)%/i)?.[1]);
  const fundedCount = Number(text.match(/total of\s+(\d+)\s+proposals/i)?.[1]);
  const forumAsOfText = text.match(/As of\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i)?.[1];
  const forumAsOfDate = forumAsOfText ? new Date(`${forumAsOfText} UTC`) : null;
  const forumAsOf = forumAsOfDate && !Number.isNaN(forumAsOfDate.getTime())
    ? forumAsOfDate.toISOString().slice(0, 10)
    : firstPost?.updated_at?.slice(0, 10) ?? fallbackDataset.treasury.asOf;

  return {
    entries,
    sourceUpdatedAt: firstPost?.updated_at ?? firstPost?.created_at ?? new Date().toISOString(),
    initialCkb: initial ?? fallbackDataset.treasury.initialCkb,
    forumRemainingCkb: forumRemaining ?? fallbackDataset.treasury.remainingCkb,
    forumPercent: Number.isFinite(percent) ? percent : fallbackDataset.treasury.remainingPercent,
    fundedProposalCount: Number.isFinite(fundedCount) && fundedCount > 0 ? fundedCount : entries.size,
    forumAsOf,
  };
}

function fallbackById(id: string) {
  return fallbackDataset.proposals.find((proposal) => proposal.id === id);
}

function mapCategoryTopic(
  topic: CategoryTopic,
  usernames: Map<number, string>,
  fundedEntries: Map<string, FundedEntry>,
  fetchedAt: string,
): Proposal {
  const id = String(topic.id);
  const proposalOverride = proposalOverridesById[id];
  const fallback = fallbackById(id);
  const fundedEntry = fundedEntries.get(id);
  const funded = Boolean(fundedEntry) || fallback?.funded === true;
  const authorId = topic.posters?.[0]?.user_id;
  const author = (authorId ? usernames.get(authorId) : undefined) ?? fallback?.author ?? 'Unknown';
  const originalUrl = `${forumBase}/t/${topic.slug}/${topic.id}`;
  const discussion = {
    likes: topic.op_like_count ?? fallback?.discussion.likes ?? null,
    replies: topic.reply_count ?? Math.max(0, (topic.posts_count ?? 1) - 1),
    views: topic.views ?? fallback?.discussion.views ?? null,
  };
  const voting = buildVoting(id, fallback?.voting ?? null);
  const statusTags = statusTagsFor(id, {
    createdAt: topic.created_at,
    discussion,
    funded,
    status: fallback?.status ?? (funded ? 'executing' : voting ? 'voting' : 'discussion'),
  }, voting);
  const completionEvidence = completionEvidenceByProposalId[id];

  return {
    id,
    slug: topic.slug,
    title: cleanTitle(topic.title),
    titleZh: proposalOverride?.titleZh ?? fallback?.titleZh,
    titleEn: proposalOverride?.titleEn ?? fallback?.titleEn,
    originalTitle: topic.title,
    summary: stripHtml(topic.excerpt ?? '') || fallback?.summary || cleanTitle(topic.title),
    overview: proposalOverride?.overview ?? fallback?.overview,
    author: proposalOverride?.author ?? author,
    originalUrl,
    createdAt: topic.created_at,
    updatedAt: topic.last_posted_at ?? topic.bumped_at ?? topic.created_at,
    tags: [],
    projectType: normalizeProjectType(proposalOverride?.projectType ?? fallback?.projectType ?? classify(topic.title, topic.tags)),
    budgetLabel: proposalOverride?.budgetLabel ?? fundedEntry?.budgetLabel ?? fallback?.budgetLabel ?? extractBudget(stripHtml(topic.excerpt ?? '')),
    discussion,
    voting,
    funded,
    fundingNote: fundedEntry?.note ?? fallback?.fundingNote ?? null,
    updates: (fallback?.updates ?? []).filter((update) =>
      (sameUsername(update.author, author) || proposalOverride?.allowNonAuthorUpdates)
      && (isManualProposalUpdate(id, update) || update.source === 'forum' || isProposalProgressUpdate(update.title))),
    status: primaryStatus(statusTags),
    statusTags,
    statusReason: statusReasonZh(statusTags, { id, createdAt: topic.created_at }),
    statusExplanationZh: proposalOverride?.statusExplanationZh ?? fallback?.statusExplanationZh,
    statusExplanationEn: proposalOverride?.statusExplanationEn ?? fallback?.statusExplanationEn,
    progressNoteZh: proposalOverride?.progressNoteZh ?? fallback?.progressNoteZh,
    progressNoteEn: proposalOverride?.progressNoteEn ?? fallback?.progressNoteEn,
    milestoneStructureZh: proposalOverride?.milestoneStructureZh ?? fallback?.milestoneStructureZh,
    milestoneStructureEn: proposalOverride?.milestoneStructureEn ?? fallback?.milestoneStructureEn,
    executionComplete: proposalOverride?.executionComplete ?? fallback?.executionComplete,
    votingPageNotFound: proposalOverride?.votingPageNotFound ?? fallback?.votingPageNotFound,
    hiddenTags: proposalOverride?.hiddenTags ?? fallback?.hiddenTags,
    lastVerifiedAt: fetchedAt,
    sources: [
      { label: 'Nervos Talk proposal', url: originalUrl },
      ...(funded ? [{ label: 'List of funded proposals', url: `${forumBase}/t/list-of-funded-proposals/7793` }] : []),
      ...(voting ? [{ label: votingSourceLabel(voting), url: voting.url }] : []),
      ...(completionEvidence ? [completionEvidence] : []),
    ],
  };
}

function needsTopicEnrichment(proposal: Proposal) {
  const age = Date.now() - new Date(proposal.createdAt).getTime();
  const isRecent = Number.isFinite(age) && age >= 0 && age <= 45 * 24 * 60 * 60 * 1_000;
  return isRecent && (!proposal.voting || proposal.voting.status === 'unknown' || !proposal.budgetLabel || !proposal.overview?.objective?.trim());
}

function isRecentProposal(proposal: Proposal) {
  const age = Date.now() - new Date(proposal.createdAt).getTime();
  return Number.isFinite(age) && age >= 0 && age <= 45 * 24 * 60 * 60 * 1_000;
}

async function enrichProposalFromTopic(proposal: Proposal, closed: boolean) {
  if (!needsTopicEnrichment(proposal) && !(closed && isRecentProposal(proposal))) return proposal;
  try {
    const detail = await fetchJson<TopicResponse>(topicEndpoint(proposal.id));
    const originalPost = detail.post_stream?.posts?.find((post) => post.post_number === 1);
    if (isAuthorDeletedFirstPost(originalPost)) return null;
    const firstPost = originalPost ?? detail.post_stream?.posts?.[0];
    const cooked = firstPost?.cooked ?? '';
    const text = stripHtml(cooked);
    if (!text) return proposal;
    const liveFields = {
      author: firstPost?.username ?? proposal.author,
      budgetLabel: proposal.budgetLabel ?? extractBudget(text),
      updatedAt: detail.last_posted_at ?? firstPost?.updated_at ?? proposal.updatedAt,
    };

    const votingUrl = extractLinks(cooked).find((url) => /https:\/\/(?:dao\.ckb\.community|(?:www\.)?metaforo\.io)\//i.test(url));
    const voting = buildVoting(proposal.id, votingUrl ? { url: votingUrl, status: 'unknown' } : proposal.voting);
    const statusTags = statusTagsFor(proposal.id, proposal, voting);
    const withVoting = { ...proposal, voting, statusTags, status: primaryStatus(statusTags) };

    // A missing budget must not cause a reviewed overview or roadmap to be
    // re-parsed and overwritten. Only generate an overview when none exists.
    if (proposal.overview?.objective?.trim()) return mergeLiveTopicEnrichment(withVoting, liveFields);

    const parsed = parseProposalOverview(cooked, text);
    const objective = parsed.objective.trim();
    const sourceIsChinese = /[\u3400-\u9fff]/u.test(objective);
    const overview: ProposalOverview = {
      ...parsed,
      ...(sourceIsChinese ? { objectiveZh: objective } : { objectiveEn: objective }),
    };
    return mergeLiveTopicEnrichment(withVoting, liveFields, overview);
  } catch {
    return proposal;
  }
}

async function fetchAllCategoryPages() {
  const topics = new Map<number, CategoryTopic>();
  const usernames = new Map<number, string>();
  for (let page = 0; page < 30; page += 1) {
    const data = await fetchJson<CategoryResponse>(`${categoryEndpoint}?page=${page}`);
    for (const user of data.users ?? []) usernames.set(user.id, user.username);
    const pageTopics = data.topic_list?.topics ?? [];
    for (const topic of pageTopics) topics.set(topic.id, topic);
    if (!data.topic_list?.more_topics_url || pageTopics.length === 0) break;
  }
  return { topics: [...topics.values()].filter((topic) => looksLikeProposal(topic.title) && !reviewedDeletedTopicSource(topic.id)), usernames };
}

async function fetchChainBalance() {
  // The CKB Explorer API rejects this GET with 415/406 unless both media-type
  // headers are present. Keep them here even though the request has no body.
  const response = await fetchJson<{ data?: Array<{ attributes?: { balance?: string } }> }>(balanceEndpoint, {
    headers: { Accept: 'application/vnd.api+json', 'Content-Type': 'application/vnd.api+json' },
  });
  const shannons = response.data?.[0]?.attributes?.balance;
  if (!shannons || !/^\d+$/.test(shannons)) return null;
  const capacity = BigInt(shannons);
  const unit = BigInt(100_000_000);
  const whole = capacity / unit;
  const fractional = (capacity % unit).toString().padStart(8, '0').replace(/0+$/, '');
  return fractional ? `${whole}.${fractional}` : whole.toString();
}

async function buildLiveDataset(): Promise<ProposalDataset> {
  const fetchedAt = new Date().toISOString();
  try {
    const latest = await fetchJson<{ version?: number; votes?: Record<string, ProposalVoting> }>('/live/metaforo/votes');
    if (latest.version === 1 && latest.votes) liveVotes = mergeVoteSnapshots(liveVotes, latest.votes);
  } catch { /* Keep the committed last verified vote snapshot on upstream failure. */ }
  const [category, fundedTopic, chainBalance] = await Promise.all([
    fetchAllCategoryPages(),
    fetchJson<TopicResponse>(fundedTopicEndpoint),
    fetchChainBalance().catch(() => null),
  ]);
  const funded = parseFundedTopic(fundedTopic);
  const enrichedProposals = await Promise.all(category.topics.map((topic) => {
    const proposal = mapCategoryTopic(topic, category.usernames, funded.entries, fetchedAt);
    return enrichProposalFromTopic(proposal, topic.closed === true);
  }));
  // Publish factual source data without waiting for translation providers.
  const proposals = enrichedProposals.filter((proposal): proposal is Proposal => proposal !== null).map(prepareLiveProposal)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const usedSlugs = new Set<string>();
  for (const proposal of proposals) {
    if (usedSlugs.has(proposal.slug)) proposal.slug = `${proposal.slug}-${proposal.id}`;
    usedSlugs.add(proposal.slug);
  }

  const initial = Number(funded.initialCkb);
  const remaining = chainBalance ?? funded.forumRemainingCkb;
  const remainingPercent = chainBalance && initial > 0
    ? Number(((Number(chainBalance) / initial) * 100).toFixed(2))
    : funded.forumPercent;

  return {
    meta: {
      generatedAt: fetchedAt,
      sourceUpdatedAt: funded.sourceUpdatedAt,
      categoryUrl: fallbackDataset.meta.categoryUrl,
      proposalCount: proposals.length,
      methodology: 'Live Discourse category and topic JSON plus the published on-chain DAO address balance.',
      isLive: true,
      usedFallback: false,
    },
    treasury: {
      initialCkb: funded.initialCkb,
      remainingCkb: remaining,
      remainingPercent,
      fundedProposalCount: funded.fundedProposalCount,
      asOf: chainBalance ? fetchedAt.slice(0, 10) : funded.forumAsOf,
      forumAsOf: funded.forumAsOf,
      balanceSource: chainBalance ? 'chain' : 'funded-list',
      sourceUrl: fallbackDataset.treasury.sourceUrl,
      addressUrl: daoAddressUrl,
    },
    proposals,
  };
}

export function loadLiveDataset() {
  if (Date.now() >= datasetExpiresAt) {
    datasetPromise = null;
    datasetExpiresAt = Date.now() + 5 * 60 * 1000;
  }
  datasetPromise ??= buildLiveDataset().catch(() => ({
    ...fallbackDataset,
    meta: { ...fallbackDataset.meta, isLive: false, usedFallback: true },
    proposals: fallbackDataset.proposals.map((proposal) => {
      const voting = buildVoting(proposal.id, proposal.voting);
      const statusTags = statusTagsFor(proposal.id, proposal, voting);
      const completionEvidence = completionEvidenceByProposalId[proposal.id];
      return {
        ...proposal,
        voting,
        status: primaryStatus(statusTags),
        statusTags,
        statusReason: statusReasonZh(statusTags, proposal),
        sources: [
          ...proposal.sources.filter((source) => !/metaforo|corrected vote/i.test(source.label)),
          ...(voting ? [{ label: votingSourceLabel(voting), url: voting.url }] : []),
          ...(completionEvidence && !proposal.sources.some((source) => source.url === completionEvidence.url) ? [completionEvidence] : []),
        ],
      };
    }),
  }));
  return datasetPromise;
}

export async function loadLiveProjectWithState(id: string, options: { forceRefresh?: boolean } = {}): Promise<ProjectReadResult<Proposal>> {
  if (reviewedDeletedTopicSource(id)) return { proposal: null, state: 'live', error: 'source-deleted' };
  if (options.forceRefresh) {
    // A user-requested retry must not reuse the failed five-minute promise.
    datasetPromise = null;
    datasetExpiresAt = 0;
  }
  const data = await loadLiveDataset();
  const base = data.proposals.find((proposal) => proposal.id === id) ?? fallbackById(id) ?? null;
  const proposalOverride = proposalOverridesById[id];
  const result = await resolveDetailSource<Proposal>(base, async () => {
    const detail = await fetchJson<TopicResponse>(topicEndpoint(id), { signal: AbortSignal.timeout(15_000) });
    if (isAuthorDeletedFirstPost(detail.post_stream?.posts?.find((post) => post.post_number === 1))) return null;
    // A topic can exist outside the proposal category or be missing from a
    // temporarily unavailable listing. Do not invent its proposal fields.
    if (!base) throw new Error('Proposal listing is unavailable for this topic');
    const posts = await loadAllTopicPosts(id, detail);
    const firstPost = posts.find((post) => post.post_number === 1) ?? posts[0];
    const cooked = firstPost?.cooked ?? '';
    const links = extractLinks(cooked);
    const votingUrl = links.find((url) => /dao\.ckb\.community|metaforo/i.test(url));
    const proposer = firstPost?.username ?? base.author;
    const selectedUpdates = proposalOverride?.useOnlyOverrideUpdates
      ? []
      : selectForumProgressUpdates(posts, proposer, id, detail.slug ?? base.slug);
    const updates = [...new Map([
      ...selectedUpdates,
      ...(proposalOverride?.updates ?? [])
        .filter((update) => proposalOverride?.allowNonAuthorUpdates || sameUsername(update.author, proposer))
        .map((update) => ({ ...update, source: 'manual' as const })),
    ].map((update) => [canonicalUpdateUrl(update.url), update])).values()]
      .sort((a, b) => new Date(a.date ?? 0).getTime() - new Date(b.date ?? 0).getTime());
    const discoveredVoting: ProposalVoting | null = votingUrl ? { url: votingUrl, status: 'unknown' } : base.voting;
    const voting = buildVoting(id, discoveredVoting);
    const discussion = {
      likes: firstPostLikeCount(firstPost, detail) ?? base.discussion.likes,
      replies: detail.reply_count ?? Math.max(0, (detail.posts_count ?? posts.length) - 1),
      views: detail.views ?? base.discussion.views,
    };
    const statusTags = statusTagsFor(id, { ...base, discussion }, voting);
    const completionEvidence = completionEvidenceByProposalId[id];
    const overview = proposalOverride?.overview ?? parseProposalOverview(cooked, base.summary);
    const proposal: Proposal = {
      ...base,
      title: cleanTitle(detail.title ?? base.originalTitle),
      originalTitle: detail.title ?? base.originalTitle,
      summary: overview.objective || base.summary,
      overview,
      author: firstPost?.username ?? base.author,
      updatedAt: detail.last_posted_at ?? firstPost?.updated_at ?? base.updatedAt,
      discussion,
      budgetLabel: proposalOverride?.budgetLabel ?? base.budgetLabel ?? extractBudget(stripHtml(cooked)),
      voting,
      updates,
      status: primaryStatus(statusTags),
      statusTags,
      statusReason: statusReasonZh(statusTags, base),
      lastVerifiedAt: new Date().toISOString(),
      sources: [
        { label: 'Nervos Talk proposal', url: base.originalUrl },
        ...(base.funded ? [{ label: 'List of funded proposals', url: `${forumBase}/t/list-of-funded-proposals/7793` }] : []),
        ...(voting ? [{ label: votingSourceLabel(voting), url: voting.url }] : []),
        ...(completionEvidence ? [completionEvidence] : []),
      ],
    };
    return prepareLiveProposal(proposal);
  });
  return data.meta.usedFallback && result.state === 'live' ? { ...result, state: 'fallback' } : result;
}

// Preserve the existing public return shape for other callers.
export async function loadLiveProject(id: string): Promise<Proposal | null> {
  return (await loadLiveProjectWithState(id)).proposal;
}

function prepareLiveProposal(proposal: Proposal): Proposal {
  const withdrawal = reviewedProposalWithdrawal(proposal.id);
  if (withdrawal) proposal = { ...proposal, status: 'ended', statusTags: ['ended'],
    statusExplanationZh: withdrawal.noteZh, statusExplanationEn: withdrawal.noteEn,
    sources: [...proposal.sources.filter(source => source.url !== withdrawal.sourceUrl), { label: 'Proposer withdrawal statement', url: withdrawal.sourceUrl }] };
  const override = proposalOverridesById[proposal.id];
  if (override?.titleZh || override?.titleEn) proposal = { ...proposal, ...(override.titleZh ? { titleZh: override.titleZh } : {}), ...(override.titleEn ? { titleEn: override.titleEn } : {}) };
  return applyPersistedMilestoneTranslations(
    applyPersistedTitleTranslation(applyProposalObjectiveOverride(applyProposalMilestoneCorrections(proposal)), !override?.titleZh && !override?.titleEn),
    !override?.overview,
  );
}

// Called after the hook has rendered source data. Independent fields translate
// together, while explicit bilingual fields keep their existing precedence.
export async function translateLiveProposal(proposal: Proposal): Promise<Proposal> {
  const prepared = prepareLiveProposal(proposal);
  const override = proposalOverridesById[proposal.id];
  const options = { useHistorical: !override?.overview };
  const [title, overview, milestones, updates] = await Promise.all([
    translateMissingProposalTitle(prepared, fetch, { useHistorical: !override?.titleZh && !override?.titleEn }),
    translateMissingProposalOverview(prepared, fetch, options),
    translateMissingProposalMilestones(prepared, fetch, options),
    translateMissingProposalUpdates(prepared, fetch),
  ]);
  return {
    ...prepared,
    titleZh: title.titleZh, titleEn: title.titleEn,
    overview: overview.overview ? { ...overview.overview, milestones: milestones.overview?.milestones ?? overview.overview.milestones } : prepared.overview,
    updates: updates.updates,
  };
}

export async function translateLiveDataset(
  data: ProposalDataset,
  onProposal: (proposal: Proposal) => void,
  isActive: () => boolean,
) {
  let index = 0;
  // Bound fan-out; a slow proposal cannot stop other ready translations.
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (isActive() && index < data.proposals.length) {
      const source = data.proposals[index++];
      try {
        const translated = await translateLiveProposal(source);
        if (isActive()) onProposal(translated);
      } catch { /* The already rendered source remains usable. */ }
    }
  }));
}
