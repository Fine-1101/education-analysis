import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  buildKnowledgeGraph,
  getInitialView,
  getExpandedView,
  findNodeById,
  findKnowledgeNode,
  findQuestionNode,
  getEdgesForNode,
  getRelatedKnowledgeNodes,
  getRelatedQuestionNodes,
  KnowledgeGraphError,
} from './knowledgeGraph.js';

const realData = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../public/data/d_knowledge.json', import.meta.url)),
    'utf8',
  ),
);
const fixtureData = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../../data/fixtures/workbench_v1.json', import.meta.url)),
    'utf8',
  ),
);

const Q7 = 'Question_q7OpB2zCMmW9wS8uNt3H';
const SHARED = 'Question_QRm48lXxzdP7Tn1WgNOf';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function countByType(items, type) {
  return items.filter((item) => item.type === type).length;
}

function positionMap(graph) {
  return new Map(
    graph.nodes.map((node) => [
      node.id,
      [node.position.x, node.position.y],
    ]),
  );
}

test('真实 D 数据：23 个知识点、38 个题目、87 条关系、15 条父子关系', () => {
  const graph = buildKnowledgeGraph(realData);

  assert.equal(graph.nodes.length, 61);
  assert.equal(countByType(graph.nodes, 'main'), 8);
  assert.equal(countByType(graph.nodes, 'sub'), 15);
  assert.equal(countByType(graph.nodes, 'question'), 38);

  assert.equal(graph.edges.filter((edge) => edge.type === 'parent').length, 15);
  assert.equal(
    graph.edges.filter((edge) => edge.type === 'question-knowledge').length,
    87,
  );
  assert.equal(graph.edges.length, 102);

  assert.equal(new Set(graph.nodes.map((node) => node.id)).size, 61);
  assert.equal(new Set(graph.edges.map((edge) => edge.id)).size, 102);
  assert.equal(graph.index.knowledgeNodeById.size, 23);
  assert.equal(graph.index.questionNodeByTitleId.size, 38);

  const r8MainTitles = new Set(
    graph.edges
      .filter(
        (edge) =>
          edge.type === 'question-knowledge' && edge.knowledgeId === 'r8S3g',
      )
      .map((edge) => edge.titleId),
  );
  assert.equal(r8MainTitles.size, 5);
});

test('初始折叠：只显示 8 个主知识点，完整图仍保留 61 个节点', () => {
  const graph = buildKnowledgeGraph(realData);
  const view = getInitialView(graph);

  assert.equal(view.nodes.length, 8);
  assert.ok(view.nodes.every((node) => node.type === 'main'));
  assert.equal(view.edges.length, 0);
  assert.equal(view.expandedKnowledgeIds.length, 0);

  // 折叠只影响可见性，不改变完整图
  assert.equal(graph.nodes.length, 61);
  assert.equal(graph.edges.length, 102);

  const positions = graph.nodes.map(
    (node) => `${node.position.x},${node.position.y}`,
  );
  assert.equal(new Set(positions).size, graph.nodes.length);
  assert.ok(
    graph.nodes.every(
      (node) =>
        Number.isFinite(node.position.x) && Number.isFinite(node.position.y),
    ),
  );
});

test('展开 r8S3g：2 个子知识点、5 道题、1 个共享题节点', () => {
  const graph = buildKnowledgeGraph(realData);
  const view = getExpandedView(graph, ['r8S3g']);

  assert.equal(view.nodes.length, 15);
  assert.equal(countByType(view.nodes, 'main'), 8);
  assert.equal(countByType(view.nodes, 'sub'), 2);
  assert.equal(countByType(view.nodes, 'question'), 5);

  assert.equal(view.edges.filter((edge) => edge.type === 'parent').length, 2);
  assert.equal(
    view.edges.filter((edge) => edge.type === 'question-knowledge').length,
    11,
  );

  const q7Nodes = view.nodes.filter((node) => node.titleId === Q7);
  assert.equal(q7Nodes.length, 1);

  const q7Edges = view.edges.filter((edge) => edge.titleId === Q7);
  assert.equal(q7Edges.length, 3);
  assert.deepEqual(
    [...new Set(q7Edges.map((edge) => edge.knowledgeId))].sort(),
    ['r8S3g', 'r8S3g_l0p5viby', 'r8S3g_n0m9rsw4'],
  );

  // 只有 r8S3g 及其子知识点被展开，没有混入其他主知识点的子节点
  const subIds = new Set(
    view.nodes.filter((node) => node.type === 'sub').map((node) => node.knowledgeId),
  );
  assert.deepEqual(
    [...subIds].sort(),
    ['r8S3g_l0p5viby', 'r8S3g_n0m9rsw4'],
  );
});

test('多主知识点展开：共享题只出现一次，多条关系边全部保留', () => {
  const graph = buildKnowledgeGraph(realData);
  const view = getExpandedView(graph, ['m3D1v', 'y9W5d']);

  const sharedNodes = view.nodes.filter((node) => node.titleId === SHARED);
  assert.equal(sharedNodes.length, 1);

  const sharedEdges = view.edges.filter((edge) => edge.titleId === SHARED);
  assert.equal(sharedEdges.length, 4);
  assert.deepEqual(
    [...new Set(sharedEdges.map((edge) => edge.knowledgeId))].sort(),
    [
      'm3D1v',
      'm3D1v_r1d7fr3l',
      'y9W5d',
      'y9W5d_c0w4mj5h',
    ],
  );
});

test('展开顺序不影响可见节点、边和基础位置', () => {
  const graph = buildKnowledgeGraph(realData);
  const forward = getExpandedView(graph, ['m3D1v', 'y9W5d']);
  const reverse = getExpandedView(graph, ['y9W5d', 'm3D1v']);

  assert.deepEqual(forward.nodeIds, reverse.nodeIds);
  assert.deepEqual(forward.edgeIds, reverse.edgeIds);
  assert.deepEqual(forward.expandedKnowledgeIds, ['m3D1v', 'y9W5d']);
  assert.deepEqual(forward.nodes.map((node) => node.position), reverse.nodes.map((node) => node.position));

  const first = buildKnowledgeGraph(clone(realData));
  const second = buildKnowledgeGraph(clone(realData));
  assert.deepEqual(positionMap(first), positionMap(second));
});

test('输入数组顺序变化不改变节点和位置', () => {
  const graph = buildKnowledgeGraph(realData);

  const shuffled = clone(realData);
  shuffled.knowledge.reverse();
  shuffled.questions.reverse();
  shuffled.question_knowledge.reverse();
  const shuffledGraph = buildKnowledgeGraph(shuffled);

  assert.deepEqual(positionMap(graph), positionMap(shuffledGraph));
  assert.deepEqual(
    graph.nodes.map((node) => node.id),
    shuffledGraph.nodes.map((node) => node.id),
  );
});

test('fixture：q01 只建一个题目节点，k01 展开显示共享题', () => {
  const graph = buildKnowledgeGraph(fixtureData);

  assert.equal(countByType(graph.nodes, 'main'), 2);
  assert.equal(countByType(graph.nodes, 'sub'), 2);
  assert.equal(countByType(graph.nodes, 'question'), 2);
  assert.equal(graph.edges.filter((edge) => edge.type === 'parent').length, 2);
  assert.equal(
    graph.edges.filter((edge) => edge.type === 'question-knowledge').length,
    6,
  );

  const q01Nodes = graph.nodes.filter((node) => node.titleId === 'q01');
  assert.equal(q01Nodes.length, 1);
  const q01Edges = graph.edges.filter((edge) => edge.titleId === 'q01');
  assert.equal(q01Edges.length, 4);
  assert.deepEqual(
    [...new Set(q01Edges.map((edge) => edge.knowledgeId))].sort(),
    ['k01', 'k02', 'sk01', 'sk02'],
  );

  const k01View = getExpandedView(graph, ['k01']);
  assert.equal(k01View.nodes.filter((node) => node.titleId === 'q01').length, 1);
  assert.equal(k01View.edges.filter((edge) => edge.titleId === 'q01').length, 2);
  assert.deepEqual(
    [...new Set(k01View.edges.filter((edge) => edge.titleId === 'q01').map((edge) => edge.knowledgeId))].sort(),
    ['k01', 'sk01'],
  );
});

test('搜索：按 ID 查询、缺失返回 null、关联查询正确', () => {
  const graph = buildKnowledgeGraph(realData);

  const r8 = findKnowledgeNode(graph, 'r8S3g');
  assert.equal(r8.id, 'knowledge:r8S3g');
  assert.equal(findKnowledgeNode(graph, 'missing'), null);
  assert.equal(findKnowledgeNode(graph, 'knowledge:r8S3g').knowledgeId, 'r8S3g');

  const q7 = findQuestionNode(graph, Q7);
  assert.equal(q7.id, `question:${Q7}`);
  assert.equal(findQuestionNode(graph, 'missing'), null);
  assert.equal(findNodeById(graph, 'missing'), null);
  assert.equal(findNodeById(graph, q7.id), q7);

  assert.deepEqual(getEdgesForNode(graph, 'missing'), []);
  assert.equal(getEdgesForNode(graph, q7.id).length, 3);

  const relatedKnowledge = getRelatedKnowledgeNodes(graph, q7.id);
  assert.deepEqual(
    relatedKnowledge.map((node) => node.knowledgeId).sort(),
    ['r8S3g', 'r8S3g_l0p5viby', 'r8S3g_n0m9rsw4'],
  );

  const relatedSubs = getRelatedKnowledgeNodes(graph, r8.id);
  assert.deepEqual(
    relatedSubs.map((node) => node.knowledgeId).sort(),
    ['r8S3g_l0p5viby', 'r8S3g_n0m9rsw4'],
  );

  const relatedParent = getRelatedKnowledgeNodes(graph, 'knowledge:r8S3g_l0p5viby');
  assert.deepEqual(
    relatedParent.map((node) => node.knowledgeId),
    ['r8S3g'],
  );

  const r8Questions = getRelatedQuestionNodes(graph, r8.id);
  assert.equal(r8Questions.length, 5);

  const sub = findKnowledgeNode(graph, 'r8S3g_l0p5viby');
  assert.equal(getRelatedQuestionNodes(graph, sub.id).length, 2);
  assert.equal(getRelatedQuestionNodes(graph, q7.id).length, 0);
});

test('输入不会被修改', () => {
  const before = JSON.stringify(realData);
  buildKnowledgeGraph(realData);
  assert.equal(JSON.stringify(realData), before);
});

test('非法输入会抛出带字段或业务ID的 KnowledgeGraphError', () => {
  const cases = [
    {
      name: '重复 knowledge_id',
      mutate: (data) => data.knowledge.push(clone(data.knowledge[0])),
      pattern: /knowledge_id 重复/,
    },
    {
      name: '重复 title_ID',
      mutate: (data) => data.questions.push(clone(data.questions[0])),
      pattern: /title_ID 重复/,
    },
    {
      name: '关系引用不存在的题目',
      mutate: (data) => {
        data.question_knowledge[0].title_ID = 'missing_title';
      },
      pattern: /不存在的题目/,
    },
    {
      name: '关系引用不存在的知识点',
      mutate: (data) => {
        data.question_knowledge[0].knowledge_id = 'missing_knowledge';
      },
      pattern: /不存在的知识点/,
    },
    {
      name: '无效 parent_id',
      mutate: (data) => {
        const sub = data.knowledge.find((item) => item.level === 'sub');
        sub.parent_id = 'missing_parent';
      },
      pattern: /parent_id 不存在/,
    },
    {
      name: '父节点不是 main',
      mutate: (data) => {
        const sub = data.knowledge.find((item) => item.level === 'sub');
        const otherSub = data.knowledge.find(
          (item) => item.level === 'sub' && item.knowledge_id !== sub.knowledge_id,
        );
        sub.parent_id = otherSub.knowledge_id;
      },
      pattern: /父节点不是主知识点/,
    },
    {
      name: '重复关系',
      mutate: (data) => data.question_knowledge.push(clone(data.question_knowledge[0])),
      pattern: /重复的题目-知识点关系/,
    },
    {
      name: '缺少 questions 数组',
      mutate: (data) => {
        delete data.questions;
      },
      pattern: /questions 必须为数组/,
    },
    {
      name: '缺少 knowledge 数组',
      mutate: (data) => {
        delete data.knowledge;
      },
      pattern: /knowledge 必须为数组/,
    },
    {
      name: '缺少 question_knowledge 数组',
      mutate: (data) => {
        delete data.question_knowledge;
      },
      pattern: /question_knowledge 必须为数组/,
    },
    {
      name: '主知识点 parent_id 非 null',
      mutate: (data) => {
        const main = data.knowledge.find((item) => item.level === 'main');
        main.parent_id = 'x';
      },
      pattern: /parent_id 必须为 null/,
    },
    {
      name: '非法满分',
      mutate: (data) => {
        data.questions[0].full_score = 0;
      },
      pattern: /full_score/,
    },
  ];

  for (const item of cases) {
    const data = clone(realData);
    item.mutate(data);
    assert.throws(
      () => buildKnowledgeGraph(data),
      (error) => {
        assert.ok(error instanceof KnowledgeGraphError, `${item.name} 应抛出 KnowledgeGraphError`);
        assert.match(error.message, item.pattern, `${item.name} 错误信息不匹配：${error.message}`);
        return true;
      },
      item.name,
    );
  }
});
