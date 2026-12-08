import assert from 'node:assert/strict';
import {
  classifyProgressUpdate,
  extractMilestoneBudget,
  kickoffPaymentMarker,
  extractProposalBudget,
  extractProposalObjective,
  isMeaningfulProgressUpdate,
  isRecentTopic,
  progressUpdateCategoryLabel,
  progressUpdatePosts,
  topicChanged,
} from '../lib/digest-activity.ts';

const now = Date.parse('2026-09-20T08:00:00.000Z');
const topic = {
  id: 10015,
  posts_count: 44,
  created_at: '2026-02-28T04:17:08.724Z',
  last_posted_at: '2026-09-13T07:45:14.665Z',
};
const equivalentState = {
  topic_id: 10015,
  posts_count: 44,
  last_posted_at: '2026-09-13T07:45:14.665+00:00',
};

assert.equal(topicChanged(topic, equivalentState), false, 'Equivalent ISO timestamps must not count as activity');
assert.equal(isRecentTopic(topic, now - 86_400_000), false, 'Historical topics must not be treated as new proposals');

const posts = [
  { post_number: 1, username: 'proposer', created_at: '2026-01-01T00:00:00Z', cooked: '<p>Proposal</p>' },
  { post_number: 2, username: 'community-member', created_at: '2026-09-20T07:00:00Z', cooked: '<h2>Weekly update</h2><p>Looks good.</p>' },
  { post_number: 3, username: 'proposer', created_at: '2026-09-20T07:10:00Z', cooked: '<p>Thanks for the feedback.</p>' },
  { post_number: 4, username: 'proposer', created_at: '2026-09-20T07:20:00Z', cooked: '<h2>Weekly update</h2><p>We completed the testnet release.</p>' },
];
const previous = { topic_id: 10015, posts_count: 1, last_posted_at: '2026-09-19T08:00:00Z' };

assert.deepEqual(
  progressUpdatePosts(posts, previous, now - 86_400_000).map((post) => post.post_number),
  [4],
  'Only a recent, meaningful update from the original proposer should qualify',
);
assert.equal(isMeaningfulProgressUpdate(posts[3].cooked), true);
assert.equal(isMeaningfulProgressUpdate('<h2>Biweekly updates</h2><p>Testnet release completed.</p>'), true);
assert.equal(isMeaningfulProgressUpdate('<p>Thanks for the feedback.</p>'), false);

const weeklyExample = '周报 2026.9.21 讨论并增加 proof of buy 中的 L1 抗审查攻击方案';
const milestoneExample = 'Pocket Node for iOS: Milestone 1 completion report Milestone 1 of the iOS grant is complete.';
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate(weeklyExample), 'zh'), '发布了周报');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate(weeklyExample), 'en'), 'Published a weekly update.');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate(milestoneExample), 'zh'), '发布了里程碑1的报告');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate(milestoneExample), 'en'), 'Published Milestone 1 completion report');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate('Biweekly report'), 'zh'), '发布了双周报');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate('Q3 quarterly report'), 'en'), 'Published a quarterly update.');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate('Project completion report'), 'zh'), '发布了结项报告');

const kireaRevision = `<p>Thanks, Arthur. These are important points, and I agree both need to be explicitly covered in the hardening scope. Milestone 1 is now updated to cover both:</p><ul><li>Enforcing the loan’s validation rules on every collateral spend, so the collateral cannot be moved in a way that bypasses the corresponding loan’s release conditions.</li><li>Verifying the actual net disbursement and repayment amounts, with tests for both paths, including cases where output balances could give a misleading result.</li></ul><p>Appreciate you taking the time to review and flag these.</p>`;
assert.deepEqual(classifyProgressUpdate(kireaRevision), { kind: 'revision' });
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate(kireaRevision), 'zh'), '更新了提案内容');
assert.equal(progressUpdateCategoryLabel(classifyProgressUpdate(kireaRevision), 'en'), 'Updated the proposal scope.');
assert.equal(isMeaningfulProgressUpdate(kireaRevision), false, 'Scope changes in feedback replies are not delivery reports');
assert.notEqual(classifyProgressUpdate('Milestone 1 现已更新，补充抵押品验证规则。').kind, 'milestone');
assert.notEqual(classifyProgressUpdate('We will publish the Milestone 1 completion report next week.').kind, 'milestone');
assert.notEqual(classifyProgressUpdate('Milestone 1 is not complete. The design review was completed.').kind, 'milestone');
assert.deepEqual(classifyProgressUpdate('milestone.3 已完成'), { kind: 'milestone', milestone: '3', completion: true });
assert.equal(classifyProgressUpdate('<h2>Weekly update</h2><p>We are working on Milestone 1.</p>').kind, 'weekly');
assert.equal(classifyProgressUpdate('<h2>Monthly report</h2><p>Milestone 1 is mentioned in our plan.</p>').kind, 'monthly');
assert.deepEqual(classifyProgressUpdate('Milestone 2 report: testing continues. Another project is complete.'), { kind: 'milestone', milestone: '2', completion: false });

const kazeFirstPost = `
  <ol>
    <li><p>Title [DIS] Kaze University Tours, Kenya Stage 2</p></li>
    <li><p>Summary This proposal requests a grant of $3,000 to run three university tours in Kenya. Each tour will teach students Bitcoin and CKB basics and get them to create their own self-custodial CKB wallet live, on the spot, using a Passkey instead of a seed phrase.</p></li>
  </ol>
  <p>Requested budget: $3,000</p>
`;
assert.equal(
  extractProposalObjective(kazeFirstPost),
  'This proposal requests a grant of $3,000 to run three university tours in Kenya. Each tour will teach students Bitcoin and CKB basics and get them to create their own self-custodial CKB wallet live, on the spot, using a Passkey instead of a seed phrase.',
  'New-proposal digests must extract the same concise objective used by the detail page, not the raw first-post preamble',
);
assert.equal(
  extractProposalBudget('This proposal requests a grant of $3,000 to run three university tours in Kenya.'),
  '$3,000',
  'The digest and proposal detail page must resolve the same requested budget',
);

assert.equal(extractProposalBudget('A demo used $300. The kickoff payment is $1,400. I am requesting $7,000, payable in CKB.'), '$7,000');
assert.equal(extractProposalBudget('A demo used $300. The proposed kickoff payment is $1,400.'), null);

const rivetMilestoneTitle = 'Milestone 1 ($2,500): CoTA Onboarding and Sovereign Passport';
const rivetMilestonePieces = [
  'CoTA account abstraction integration',
  'Rivet subsidized CoTA cell creation (approx. 150 CKB per user)',
];
assert.deepEqual(
  extractMilestoneBudget(rivetMilestoneTitle, rivetMilestonePieces, '$2,500'),
  { value: '$2,500', confidence: 4 },
  'A structured Budget column must outrank operational amounts in milestone deliverables',
);
assert.deepEqual(
  extractMilestoneBudget(rivetMilestoneTitle, rivetMilestonePieces),
  { value: '$2,500', confidence: 3 },
  'A parenthesized amount in the milestone title must be recognized even without preceding whitespace',
);
assert.deepEqual(
  extractMilestoneBudget('Milestone 1: CoTA Onboarding', rivetMilestonePieces),
  { value: null, confidence: 0 },
  'An operational CKB amount in ordinary deliverable text must not become the milestone budget',
);

// CKB IDL 11031: stage zero and Week 0 are identifiers, not funding amounts.
const idlAmounts = [500, 1000, 1500, 1000, 1000];
const idlBudgets = idlAmounts.map((amount, index) => extractMilestoneBudget(
  `Milestone ${index}: ${index === 0 ? 'Initial Funding' : 'Delivery'}`,
  ['Deliverables:', 'Public roadmap and issue board', `ETA: Week ${index}`, `Budget: $${amount}`],
));
assert.deepEqual(idlBudgets.map((item) => item.value), idlAmounts.map((amount) => `$${amount}`));
assert.equal(idlBudgets.reduce((total, item) => total + Number(item.value.slice(1)), 0), 5000);
assert.deepEqual(extractMilestoneBudget('Milestone 10: Initial Funding', ['ETA: Week 0']), { value: null, confidence: 0 });
assert.equal(extractMilestoneBudget('Milestone 0: Initial Funding', ['Budget: 0']).value, '0');
assert.equal(extractMilestoneBudget('Milestone 0', [], '0').value, '0');
assert.equal(extractMilestoneBudget('Milestone 0 ($0)', []).value, '$0');

console.log('Validated daily digest activity classification.');

assert.deepEqual(kickoffPaymentMarker('Kickoff', '$3,000', 'Month 0'), { key: 'kickoff', title: 'Kickoff (Month 0)' });
assert.equal(kickoffPaymentMarker('Kickoff', '', 'Month 0'), null, 'A prose kickoff without a structured budget is not a payment stage');
assert.equal(kickoffPaymentMarker('Project Kickoff and Design Document V1', '$3,000'), null);
assert.equal(kickoffPaymentMarker('Milestone 0', '$500', 'Week 0'), null, 'Existing numbered-stage parsing is unchanged');
assert.equal(kickoffPaymentMarker('Total', '$15,000'), null, 'Do not count the payment-table total as a stage');
