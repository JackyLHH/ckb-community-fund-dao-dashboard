import assert from 'node:assert/strict';
import { reviewedDetailCache } from '../lib/proposal-detail-ux.ts';
import { completionEvidenceByProposalId } from '../lib/status-evidence.ts';
import { applyProposalObjectiveOverride, applyProposalMilestoneCorrections, proposalOverridesById } from '../lib/proposal-overrides.ts';

const kaze = proposalOverridesById['10736'];
assert.ok(kaze, 'Proposal 10736 must have a reviewed data override');
assert.equal(kaze.budgetLabel, '$3,000');
assert.equal(kaze.projectType, 'Community & Content');
assert.equal(
  kaze.overview?.objectiveEn,
  'This proposal requests $3,000 to run three university tours in Kenya, teaching 210–300 students Bitcoin and CKB fundamentals and guiding them to create self-custodial CKB wallets with Kaze’s Passkey flow. Each three-hour tour also includes app installation, a campus mapping activity, and ambassador recruitment.',
);
assert.equal(
  kaze.overview?.objectiveZh,
  '该提案申请 3,000 美元，在肯尼亚三所大学开展巡回活动，向 210–300 名学生介绍比特币和 CKB 基础知识，并指导他们使用 Kaze 的 Passkey 流程现场创建自托管 CKB 钱包。每场三小时活动还包括安装应用、校园地点标注和校园大使招募。',
);
assert.equal(kaze.overview?.milestones.length, 3);

const voteCalculation = proposalOverridesById['7120'];
assert.equal(voteCalculation.titleZh, '修改票数的计算方式');
assert.equal(voteCalculation.titleEn, 'Changing How Votes Are Calculated');

const invisibookUpdates = proposalOverridesById['10015'].updates ?? [];
const september21 = invisibookUpdates.find((update) => /\/10015\/45(?:\?|$)/.test(update.url));
const september28 = invisibookUpdates.find((update) => /\/10015\/46(?:\?|$)/.test(update.url));
assert.match(september21?.titleEn ?? '', /L1 censorship-resistance/);
assert.match(september28?.titleEn ?? '', /CKB contract/);

console.log('Validated reviewed proposal overrides.');

const before = {
  id: '10937', budgetLabel: '$5,000', approvedBudget: 'unchanged',
  overview: { objective: 'Live source overview', milestones: [
    { title: 'M3', descriptionEn: 'Another milestone', descriptionZh: '其他里程碑', budget: '$1,000' },
    { title: 'M4: Keeper tip, pledge window and early finalization', description: 'Original English', descriptionEn: 'Original English', descriptionZh: '显示在活动中 page.', budget: '$800', eta: 'Week 12' },
  ] },
};
const corrected = applyProposalMilestoneCorrections(before);
assert.equal(corrected.overview.milestones[0], before.overview.milestones[0]);
assert.deepEqual({ ...corrected.overview.milestones[1], descriptionZh: before.overview.milestones[1].descriptionZh }, before.overview.milestones[1], 'Only the requested Chinese description changes');
assert.ok(corrected.overview.milestones[1].descriptionZh.endsWith('创作者可在目标达成后提前结算；该选项在创建活动时设置，此后不可更改，并在活动页面展示。'));
assert.equal(corrected.overview.objective, before.overview.objective);
assert.equal(before.overview.milestones[1].descriptionZh, '显示在活动中 page.', 'Do not mutate source data');
assert.equal(proposalOverridesById['10739'].budgetLabel, '$5,000');
assert.equal(applyProposalMilestoneCorrections({ id: 'unknown' }).id, 'unknown');

const ryptoSource = {
  id: '11523',
  budgetLabel: '$7,125',
  status: 'discussion',
  updates: [],
  overview: {
    objective: 'Forum source overview',
    milestones: [
      { title: 'Phase 1 of this campaign', description: 'Historical recap' },
      { title: 'Phase 2 will build on the audience', description: 'Proposal overview', budget: '$7,125' },
    ],
  },
};
const rypto = applyProposalMilestoneCorrections(ryptoSource);
const ryptoMilestones = rypto.overview.milestones;
assert.deepEqual(ryptoMilestones.map(({ titleEn, titleZh, budget }) => [titleEn, titleZh, budget]), [
  ['Transition month (December 2026)', '过渡月（2026 年 12 月）', '$1,125'],
  ['Month 1 (January 2027)', '第 1 个月（2027 年 1 月）', '$1,500'],
  ['Month 2 (February 2027)', '第 2 个月（2027 年 2 月）', '$1,500'],
  ['Month 3 (March 2027)', '第 3 个月（2027 年 3 月）', '$1,500'],
  ['Month 4 (April 2027)', '第 4 个月（2027 年 4 月）', '$1,500'],
]);
assert.ok(ryptoMilestones.every(({ description, descriptionZh }) => description && descriptionZh));
assert.match(ryptoMilestones[0].description, /Phase 1/);
assert.doesNotMatch(ryptoMilestones[0].description, /AMA|written posts/);
assert.doesNotMatch(ryptoMilestones[3].description, /campaign summary/);
assert.match(ryptoMilestones[4].description, /campaign summary/);
assert.match(ryptoMilestones[4].descriptionZh, /活动总结/);
assert.equal(ryptoMilestones.reduce((total, { budget }) => total + Number(budget.replace(/[^0-9]/g, '')), 0), 7125);
assert.deepEqual({ ...rypto, overview: ryptoSource.overview }, ryptoSource);
assert.equal(rypto.overview.objective, ryptoSource.overview.objective);
assert.equal(ryptoSource.overview.milestones.length, 2);
assert.deepEqual(
  reviewedDetailCache(ryptoSource, proposalOverridesById['11523']).overview.milestones,
  ryptoMilestones,
);
const ryptoPhase1 = proposalOverridesById['10364'];
assert.deepEqual(ryptoPhase1.statusTags, ['vote-passed', 'completed']);
assert.equal(ryptoPhase1.executionComplete, true);
assert.match(ryptoPhase1.statusExplanationEn, /final campaign report/);
assert.match(ryptoPhase1.statusExplanationZh, /结项报告/);
assert.equal(completionEvidenceByProposalId['10364'].url,
  'https://talk.nervos.org/t/dis-rypto-ckb-content-advocacy-campaign/10364/12');
assert.deepEqual(ryptoPhase1.overview.milestones.map(({ budget }) => budget), Array(4).fill('$1,125'));
assert.equal(completionEvidenceByProposalId['11523'], undefined);

const tranfrSource = {
  id: '11585',
  status: 'discussion',
  budgetLabel: null,
  updates: [],
  overview: {
    objective: 'TypeScript SDK: enables developers and wallets to integrate Tranfr natively.',
    milestones: [{ title: 'Phase 2 scope', budget: '$1,000' }],
  },
};
const tranfr = reviewedDetailCache(tranfrSource, proposalOverridesById['11585']);
assert.equal(tranfr.status, 'discussion');
assert.equal(tranfr.budgetLabel, '$6,500');
assert.match(tranfr.overview.objectiveEn, /12 weeks/);
assert.match(tranfr.overview.objectiveZh, /12 周/);
assert.deepEqual(tranfr.overview.milestones.map(({ title, budget, etaEn }) => [title.split(':')[0], budget, etaEn]), [
  ['M1', '$3,000', 'Weeks 1–5'],
  ['M2', '$1,000', 'Weeks 6–7'],
  ['M3', '$1,500', 'Weeks 8–10'],
  ['M4', '$1,000', 'Weeks 9–12'],
]);
assert.ok(tranfr.overview.milestones.every(({ titleZh, descriptionZh, etaZh }) => titleZh && descriptionZh && etaZh));
for (const milestone of tranfr.overview.milestones) {
  assert.ok((milestone.descriptionEn ?? milestone.description).startsWith(milestone.etaEn));
  assert.ok(milestone.descriptionZh.startsWith(milestone.etaZh));
}
assert.match(tranfr.overview.milestones[1].description, /reviewer sign-off/);
assert.equal(tranfrSource.overview.milestones.length, 1);

const vellumReview = proposalOverridesById['10613'];
const vellumCompletion = vellumReview.updates?.find(({ url }) => url.endsWith('/10613/30'));
assert.deepEqual(vellumReview.statusTags, ['vote-passed', 'completed']);
assert.equal(vellumReview.executionComplete, true);
assert.equal(vellumReview.overview.milestones.length, 4);
assert.equal(vellumCompletion.url, completionEvidenceByProposalId['10613'].url);
assert.equal(vellumCompletion.author, 'truthixify');
assert.equal(vellumCompletion.date, '2026-12-24T15:58:56.857Z');

const twineSource = { id: '11228', budgetLabel: '$12,000', status: 'discussion', updates: [{ url: 'source' }], overview: { objective: 'Forum source overview', milestones: [{ title: 'M1', description: 'Live roadmap', budget: '$2,400' }] } };
const twine = applyProposalObjectiveOverride(twineSource);
assert.equal(twine.overview.milestones, twineSource.overview.milestones, 'An objective correction preserves the original roadmap');
assert.equal(twine.budgetLabel, twineSource.budgetLabel);
assert.equal(twine.status, twineSource.status);
assert.equal(twine.updates, twineSource.updates);
assert.equal(twineSource.overview.objective, 'Forum source overview', 'Source data is immutable');
assert.equal(twine.overview.objectiveEn, proposalOverridesById['11228'].overviewObjective.en);
assert.equal(twine.overview.objectiveZh, proposalOverridesById['11228'].overviewObjective.zh);

const crowdCellRoadmap = [
  ['M0: Trustless finalization, rebrand, landing page (delivered)', 1500, '登录页面', '项目介绍页'],
  ['M1: Dashboards and discovery', 1200, '我的订阅', '我的认捐'],
  ['M2: Creator identity', 900, '创建者身份', '创建者身份'],
  ['M3: Creator tooling and first real campaigns', 600, '移动端问答', '移动端质量测试'],
  ['M4: Keeper tip, pledge window and early finalization', 800, '显示在活动中 page.', '并在活动页面展示'],
];
const crowdCellReply = {
  url: 'https://talk.nervos.org/t/dis-crowdcell-from-testnet-demo-to-a-crowdfunding-product-on-ckb-crowdcell-ckb/10937/27',
  author: 'Ayoub_Lesfer',
  date: '2026-12-21T16:30:11.834Z',
};
const unreviewedReply = { ...crowdCellReply, title: 'CrowdCell update', titleZh: '目前，我们已经解决了并发质押的问题' };
const earlierCrowdCellUpdate = { url: crowdCellReply.url.replace(/27$/, '25'), title: 'Earlier progress report' };
const crowdCellM3Title = '[Status Update] M3: most of it is live, and I’m looking for campaigns';
const crowdCellM3Reply = {
  url: crowdCellReply.url.replace(/27$/, '28'),
  author: crowdCellReply.author,
  date: '2026-12-22T11:04:38.047Z',
  title: crowdCellM3Title,
  titleEn: crowdCellM3Title,
  titleZh: '[状态更新] M3：大部分已上线，我正在寻找推广活动',
};
const oldCrowdCell = {
  id: '10937', status: 'executing', budgetLabel: '$5,000', updates: [earlierCrowdCellUpdate, unreviewedReply, crowdCellM3Reply],
  overview: { milestones: crowdCellRoadmap.map(([title, budget, descriptionZh], index) => ({
    title, budget, descriptionZh, descriptionEn: `English source ${index}`,
  })) },
};
const refreshed = reviewedDetailCache(oldCrowdCell, proposalOverridesById['10937']);
assert.equal(refreshed.updates.length, 3, 'A reviewed title replaces the cached update at the same source URL');
assert.equal(refreshed.updates[0], earlierCrowdCellUpdate);
assert.deepEqual(refreshed.updates[1], {
  ...crowdCellReply,
  title: 'Concurrent pledge retry is live, and a two-wallet test passed on testnet',
  titleEn: 'Concurrent pledge retry is live, and a two-wallet test passed on testnet',
  titleZh: '并发认捐重试功能已上线，双钱包测试已在测试网通过',
});
assert.equal(oldCrowdCell.updates[1], unreviewedReply);
assert.deepEqual(refreshed.updates[2], {
  ...crowdCellM3Reply,
  titleZh: 'M3 进展：大部分功能已在测试网上线，正在征集众筹项目',
});
assert.equal(oldCrowdCell.updates[2], crowdCellM3Reply);

const correctedRoadmap = refreshed.overview.milestones;
crowdCellRoadmap.forEach(([, , stale, expected], index) => {
  assert.ok(correctedRoadmap[index].descriptionZh.includes(expected));
  assert.equal(oldCrowdCell.overview.milestones[index].descriptionZh, stale);
  const { titleZh, descriptionZh, ...sourceFields } = correctedRoadmap[index];
  const { descriptionZh: oldTranslation, ...oldSourceFields } = oldCrowdCell.overview.milestones[index];
  assert.deepEqual(sourceFields, oldSourceFields);
});
assert.equal(correctedRoadmap.reduce((sum, row) => sum + row.budget, 0), 5000);
assert.equal(refreshed.status, oldCrowdCell.status);
assert.equal(refreshed.budgetLabel, '$5,000 USD');
assert.equal(oldCrowdCell.budgetLabel, '$5,000');
assert.equal(proposalOverridesById['11031'].budgetLabel, '$5,000 USD');
