/**
 * D 模块知识地图的纯数据模型。
 *
 * 本文件不依赖 Vue、ECharts 或浏览器 API，只负责：
 * - 校验 knowledge / questions / question_knowledge 三个数组；
 * - 构建唯一的 knowledge 与 question 节点；
 * - 构建 parent、question-knowledge 两类边；
 * - 提供初始折叠、按主知识点展开、搜索和关联查询；
 * - 使用确定性圆环布局，保证重复计算和展开顺序不改变位置。
 *
 * 数据契约见 DEVELOPMENT_PLAN.md 第 13 节。
 */

import { layoutConfig } from './knowledgeMapConfig.js';

export const KNOWLEDGE_PREFIX = 'knowledge:';
export const QUESTION_PREFIX = 'question:';

const PARENT_EDGE = 'parent';
const QUESTION_KNOWLEDGE_EDGE = 'question-knowledge';

export class KnowledgeGraphError extends Error {
  constructor(message) {
    super(message);
    this.name = 'KnowledgeGraphError';
  }
}

function fail(message) {
  throw new KnowledgeGraphError(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail(`${field} 必须为非空字符串`);
  }
}

function assertArray(value, field) {
  if (!Array.isArray(value)) {
    fail(`${field} 必须为数组`);
  }
}

function roundCoordinate(value) {
  return Math.round(value * 100) / 100;
}

/**
 * 校验输入并返回规范化后的索引。
 * 不修改传入的 knowledge / questions / question_knowledge 对象。
 */
function validateInput(input) {
  if (!isRecord(input)) {
    fail('输入必须为对象，并包含 knowledge、questions、question_knowledge');
  }

  assertArray(input.knowledge, 'knowledge');
  assertArray(input.questions, 'questions');
  assertArray(input.question_knowledge, 'question_knowledge');

  const knowledgeById = new Map();
  const mainIds = new Set();
  const subIds = new Set();

  input.knowledge.forEach((item, index) => {
    const position = `knowledge[${index}]`;
    if (!isRecord(item)) {
      fail(`${position} 必须为对象`);
    }
    assertNonEmptyString(item.knowledge_id, `${position}.knowledge_id`);

    const knowledgeId = item.knowledge_id;
    if (knowledgeById.has(knowledgeId)) {
      fail(`knowledge_id 重复：${knowledgeId}`);
    }
    if (item.level !== 'main' && item.level !== 'sub') {
      fail(`${position}.level 必须为 main 或 sub：${knowledgeId}`);
    }

    if (item.level === 'main') {
      if (item.parent_id !== null) {
        fail(`主知识点 ${knowledgeId} 的 parent_id 必须为 null`);
      }
      mainIds.add(knowledgeId);
    } else {
      assertNonEmptyString(item.parent_id, `${position}.parent_id`);
      subIds.add(knowledgeId);
    }

    knowledgeById.set(knowledgeId, {
      knowledgeId,
      level: item.level,
      parentId: item.parent_id,
    });
  });

  for (const subId of subIds) {
    const item = knowledgeById.get(subId);
    const parent = knowledgeById.get(item.parentId);
    if (!parent) {
      fail(`子知识点 ${subId} 的 parent_id 不存在：${item.parentId}`);
    }
    if (parent.level !== 'main') {
      fail(`子知识点 ${subId} 的父节点不是主知识点：${item.parentId}`);
    }
    if (item.parentId === subId) {
      fail(`子知识点 ${subId} 的 parent_id 不能指向自身`);
    }
  }

  const questionByTitleId = new Map();

  input.questions.forEach((item, index) => {
    const position = `questions[${index}]`;
    if (!isRecord(item)) {
      fail(`${position} 必须为对象`);
    }
    assertNonEmptyString(item.title_ID, `${position}.title_ID`);

    const titleId = item.title_ID;
    if (questionByTitleId.has(titleId)) {
      fail(`title_ID 重复：${titleId}`);
    }
    if (
      typeof item.full_score !== 'number' ||
      !Number.isFinite(item.full_score) ||
      item.full_score <= 0
    ) {
      fail(`${position}.full_score 必须为有限正数：${titleId}`);
    }

    questionByTitleId.set(titleId, {
      titleId,
      fullScore: item.full_score,
    });
  });

  const relationKeys = new Set();
  const relations = [];

  input.question_knowledge.forEach((item, index) => {
    const position = `question_knowledge[${index}]`;
    if (!isRecord(item)) {
      fail(`${position} 必须为对象`);
    }
    assertNonEmptyString(item.title_ID, `${position}.title_ID`);
    assertNonEmptyString(item.knowledge_id, `${position}.knowledge_id`);

    const titleId = item.title_ID;
    const knowledgeId = item.knowledge_id;

    if (!questionByTitleId.has(titleId)) {
      fail(`${position} 引用了不存在的题目：${titleId}`);
    }
    if (!knowledgeById.has(knowledgeId)) {
      fail(`${position} 引用了不存在的知识点：${knowledgeId}`);
    }

    const key = `${titleId}\u0000${knowledgeId}`;
    if (relationKeys.has(key)) {
      fail(`重复的题目-知识点关系：${titleId} / ${knowledgeId}`);
    }
    relationKeys.add(key);
    relations.push({ titleId, knowledgeId });
  });

  return {
    knowledgeById,
    mainIds,
    subIds,
    questionByTitleId,
    relations,
  };
}

function createKnowledgeNode(item) {
  return {
    id: `${KNOWLEDGE_PREFIX}${item.knowledgeId}`,
    type: item.level,
    knowledgeId: item.knowledgeId,
    level: item.level,
    parentId: item.parentId,
    label: item.knowledgeId,
    position: { x: 0, y: 0 },
  };
}

function createQuestionNode(item) {
  return {
    id: `${QUESTION_PREFIX}${item.titleId}`,
    type: 'question',
    titleId: item.titleId,
    label: item.titleId,
    fullScore: item.fullScore,
    position: { x: 0, y: 0 },
  };
}

/**
 * 确定性圆环布局：
 * - 主知识点按 knowledge_id 排序后均匀分布在内环；
 * - 子知识点围绕父节点角度展开；
 * - 题目按 title_ID 排序后分布在最外环；
 * - 共享题目只有一个 title_ID，因此只有一个基础坐标；
 * - 不使用随机数、时间或学生数据，展开顺序不影响位置。
 */
function assignLayout(mainNodes, subNodes, questionNodes, userLayout = {}) {
  const layout = {
    ...layoutConfig,
    ...userLayout,
    center: {
      ...layoutConfig.center,
      ...(userLayout.center || {}),
    },
  };

  const center = layout.center;
  const mainAngleByKnowledgeId = new Map();

  mainNodes.forEach((node, index) => {
    const angle =
      mainNodes.length === 0
        ? layout.mainStartAngle
        : layout.mainStartAngle + (2 * Math.PI * index) / mainNodes.length;
    mainAngleByKnowledgeId.set(node.knowledgeId, angle);
    node.position = {
      x: roundCoordinate(center.x + layout.mainRadius * Math.cos(angle)),
      y: roundCoordinate(center.y + layout.mainRadius * Math.sin(angle)),
    };
  });

  const subsByParent = new Map();
  subNodes.forEach((node) => {
    if (!subsByParent.has(node.parentId)) {
      subsByParent.set(node.parentId, []);
    }
    subsByParent.get(node.parentId).push(node);
  });

  for (const mainNode of mainNodes) {
    const siblings = subsByParent.get(mainNode.knowledgeId) || [];
    const baseAngle =
      mainAngleByKnowledgeId.get(mainNode.knowledgeId) ?? layout.mainStartAngle;

    siblings.forEach((node, index) => {
      const offset =
        siblings.length === 1
          ? 0
          : (index / (siblings.length - 1) - 0.5) * layout.subSpread;
      const angle = baseAngle + offset;
      node.position = {
        x: roundCoordinate(center.x + layout.subRadius * Math.cos(angle)),
        y: roundCoordinate(center.y + layout.subRadius * Math.sin(angle)),
      };
    });
  }

  // 题目数量多时，自动扩大外环半径，避免节点过密。
  const questionRadius =
    questionNodes.length === 0
      ? layout.questionRadius
      : Math.max(
          layout.questionRadius,
          (questionNodes.length * layout.minNodeDistance) / (2 * Math.PI),
        );

  questionNodes.forEach((node, index) => {
    const angle =
      questionNodes.length === 0
        ? layout.questionStartAngle
        : layout.questionStartAngle +
          (2 * Math.PI * index) / questionNodes.length;
    node.position = {
      x: roundCoordinate(center.x + questionRadius * Math.cos(angle)),
      y: roundCoordinate(center.y + questionRadius * Math.sin(angle)),
    };
  });

  return {
    ...layout,
    questionRadius,
  };
}

function buildEdges(subNodes, relations) {
  const parentEdges = subNodes
    .slice()
    .sort(
      (left, right) =>
        left.parentId.localeCompare(right.parentId) ||
        left.knowledgeId.localeCompare(right.knowledgeId),
    )
    .map((node) => ({
      id: `${PARENT_EDGE}:${node.parentId}->${node.knowledgeId}`,
      source: `${KNOWLEDGE_PREFIX}${node.parentId}`,
      target: node.id,
      type: PARENT_EDGE,
      parentId: node.parentId,
      childId: node.knowledgeId,
    }));

  const questionKnowledgeEdges = relations
    .slice()
    .sort(
      (left, right) =>
        left.titleId.localeCompare(right.titleId) ||
        left.knowledgeId.localeCompare(right.knowledgeId),
    )
    .map((relation) => ({
      id: `${QUESTION_KNOWLEDGE_EDGE}:${relation.titleId}->${relation.knowledgeId}`,
      source: `${QUESTION_PREFIX}${relation.titleId}`,
      target: `${KNOWLEDGE_PREFIX}${relation.knowledgeId}`,
      type: QUESTION_KNOWLEDGE_EDGE,
      titleId: relation.titleId,
      knowledgeId: relation.knowledgeId,
    }));

  return {
    parentEdges,
    questionKnowledgeEdges,
    edges: [...parentEdges, ...questionKnowledgeEdges],
  };
}

function buildIndex(nodes, edges) {
  const nodeById = new Map();
  const knowledgeNodeById = new Map();
  const questionNodeByTitleId = new Map();
  const edgesByNodeId = new Map();
  const childrenByMainId = new Map();
  const directQuestionIdsByKnowledgeId = new Map();
  const knowledgeIdsByQuestionTitle = new Map();

  nodes.forEach((node) => {
    nodeById.set(node.id, node);
    if (node.type === 'question') {
      questionNodeByTitleId.set(node.titleId, node);
    } else {
      knowledgeNodeById.set(node.knowledgeId, node);
    }
  });

  const addToIndex = (map, key, value) => {
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key).push(value);
  };

  edges.forEach((edge) => {
    addToIndex(edgesByNodeId, edge.source, edge);
    addToIndex(edgesByNodeId, edge.target, edge);

    if (edge.type === PARENT_EDGE) {
      addToIndex(childrenByMainId, edge.parentId, edge.childId);
    }

    if (edge.type === QUESTION_KNOWLEDGE_EDGE) {
      addToIndex(directQuestionIdsByKnowledgeId, edge.knowledgeId, edge.titleId);
      addToIndex(knowledgeIdsByQuestionTitle, edge.titleId, edge.knowledgeId);
    }
  });

  return {
    nodeById,
    knowledgeNodeById,
    questionNodeByTitleId,
    edgesByNodeId,
    childrenByMainId,
    directQuestionIdsByKnowledgeId,
    knowledgeIdsByQuestionTitle,
  };
}

/**
 * 构建完整图模型。输入不会被修改。
 *
 * @param {{knowledge: object[], questions: object[], question_knowledge: object[]}} input
 * @param {{layout?: object}} [options]
 * @returns {{nodes: object[], edges: object[], index: object, layout: object}}
 */
export function buildKnowledgeGraph(input, options = {}) {
  const parsed = validateInput(input);

  const mainNodes = [...parsed.mainIds]
    .sort()
    .map((knowledgeId) => createKnowledgeNode(parsed.knowledgeById.get(knowledgeId)));
  const subNodes = [...parsed.subIds]
    .sort((left, right) => {
      const leftParent = parsed.knowledgeById.get(left).parentId;
      const rightParent = parsed.knowledgeById.get(right).parentId;
      return leftParent.localeCompare(rightParent) || left.localeCompare(right);
    })
    .map((knowledgeId) => createKnowledgeNode(parsed.knowledgeById.get(knowledgeId)));
  const questionNodes = [...parsed.questionByTitleId.keys()]
    .sort()
    .map((titleId) => createQuestionNode(parsed.questionByTitleId.get(titleId)));

  const nodes = [...mainNodes, ...subNodes, ...questionNodes];
  const layout = assignLayout(mainNodes, subNodes, questionNodes, options.layout);
  const { edges } = buildEdges(subNodes, parsed.relations);
  const index = buildIndex(nodes, edges);

  return { nodes, edges, index, layout };
}

function normalizeExpandedKnowledgeIds(graph, expandedKnowledgeIds) {
  if (expandedKnowledgeIds === null || expandedKnowledgeIds === undefined) {
    return new Set();
  }

  const values =
    expandedKnowledgeIds instanceof Set
      ? [...expandedKnowledgeIds]
      : Array.isArray(expandedKnowledgeIds)
        ? expandedKnowledgeIds
        : [expandedKnowledgeIds];

  const selected = new Set();
  for (const value of values) {
    if (typeof value !== 'string') {
      continue;
    }
    const knowledgeId = value.startsWith(KNOWLEDGE_PREFIX)
      ? value.slice(KNOWLEDGE_PREFIX.length)
      : value;
    const node = graph.index.knowledgeNodeById.get(knowledgeId);
    if (node && node.type === 'main') {
      selected.add(knowledgeId);
    }
  }
  return selected;
}

function createView(graph, visibleNodeIds, visibleEdgeIds, expandedKnowledgeIds) {
  const nodes = graph.nodes.filter((node) => visibleNodeIds.has(node.id));
  const edges = graph.edges.filter((edge) => visibleEdgeIds.has(edge.id));

  return {
    nodes,
    edges,
    nodeIds: nodes.map((node) => node.id),
    edgeIds: edges.map((edge) => edge.id),
    expandedKnowledgeIds: [...expandedKnowledgeIds].sort(),
  };
}

/**
 * 初始折叠视图：只显示 8 个主知识点，不显示子知识点、题目和任何边。
 * 完整 graph 不受影响。
 */
export function getInitialView(graph) {
  const visibleNodeIds = new Set(
    graph.nodes.filter((node) => node.type === 'main').map((node) => node.id),
  );
  return createView(graph, visibleNodeIds, new Set(), new Set());
}

/**
 * 展开一个或多个主知识点。
 *
 * 可见内容：
 * - 全部主知识点（8 个）；
 * - 被展开主知识点的子知识点；
 * - 被展开主知识点直接关联的题目；
 * - 通过其子知识点关联的题目；
 * - 上述范围内的 parent 边和 question-knowledge 边。
 *
 * 未知 ID 会被忽略；同一题目只出现一次；展开顺序不影响结果和位置。
 */
export function getExpandedView(graph, expandedKnowledgeIds = []) {
  const selected = normalizeExpandedKnowledgeIds(graph, expandedKnowledgeIds);
  if (selected.size === 0) {
    return getInitialView(graph);
  }

  const visibleNodeIds = new Set(
    graph.nodes.filter((node) => node.type === 'main').map((node) => node.id),
  );
  const allowedKnowledgeIds = new Set();
  const visibleQuestionIds = new Set();

  const addQuestionsOfKnowledge = (knowledgeId) => {
    const titleIds =
      graph.index.directQuestionIdsByKnowledgeId.get(knowledgeId) || [];
    titleIds.forEach((titleId) => visibleQuestionIds.add(titleId));
  };

  for (const mainId of selected) {
    allowedKnowledgeIds.add(mainId);
    addQuestionsOfKnowledge(mainId);

    const childIds = graph.index.childrenByMainId.get(mainId) || [];
    for (const childId of childIds) {
      const childNode = graph.index.knowledgeNodeById.get(childId);
      if (childNode) {
        visibleNodeIds.add(childNode.id);
        allowedKnowledgeIds.add(childId);
        addQuestionsOfKnowledge(childId);
      }
    }
  }

  visibleQuestionIds.forEach((titleId) => {
    const questionNode = graph.index.questionNodeByTitleId.get(titleId);
    if (questionNode) {
      visibleNodeIds.add(questionNode.id);
    }
  });

  const visibleEdgeIds = new Set();
  for (const edge of graph.edges) {
    if (edge.type === PARENT_EDGE) {
      if (visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)) {
        visibleEdgeIds.add(edge.id);
      }
      continue;
    }

    if (edge.type === QUESTION_KNOWLEDGE_EDGE) {
      if (
        visibleQuestionIds.has(edge.titleId) &&
        allowedKnowledgeIds.has(edge.knowledgeId)
      ) {
        visibleEdgeIds.add(edge.id);
      }
    }
  }

  return createView(graph, visibleNodeIds, visibleEdgeIds, selected);
}

export function findNodeById(graph, nodeId) {
  if (!graph || typeof nodeId !== 'string') {
    return null;
  }
  return graph.index.nodeById.get(nodeId) || null;
}

export function findKnowledgeNode(graph, knowledgeId) {
  if (!graph || typeof knowledgeId !== 'string') {
    return null;
  }
  const rawId = knowledgeId.startsWith(KNOWLEDGE_PREFIX)
    ? knowledgeId.slice(KNOWLEDGE_PREFIX.length)
    : knowledgeId;
  return graph.index.knowledgeNodeById.get(rawId) || null;
}

export function findQuestionNode(graph, titleId) {
  if (!graph || typeof titleId !== 'string') {
    return null;
  }
  const rawId = titleId.startsWith(QUESTION_PREFIX)
    ? titleId.slice(QUESTION_PREFIX.length)
    : titleId;
  return graph.index.questionNodeByTitleId.get(rawId) || null;
}

export function getEdgesForNode(graph, nodeId) {
  if (!graph || typeof nodeId !== 'string') {
    return [];
  }
  return (graph.index.edgesByNodeId.get(nodeId) || []).slice();
}

/**
 * 获取与节点直接关联的知识点节点：
 * - question：所有归属知识点；
 * - main：其子知识点；
 * - sub：其父知识点。
 * 节点不存在时返回 []。
 */
export function getRelatedKnowledgeNodes(graph, nodeId) {
  const node = findNodeById(graph, nodeId);
  if (!node) {
    return [];
  }

  const knowledgeIds = new Set();
  for (const edge of getEdgesForNode(graph, nodeId)) {
    if (edge.type === PARENT_EDGE) {
      // 只取边的另一端，避免把查询节点自身也当作“关联知识点”
      knowledgeIds.add(edge.source === nodeId ? edge.childId : edge.parentId);
    }
    if (edge.type === QUESTION_KNOWLEDGE_EDGE && node.type === 'question') {
      knowledgeIds.add(edge.knowledgeId);
    }
  }

  return [...knowledgeIds]
    .map((knowledgeId) => graph.index.knowledgeNodeById.get(knowledgeId))
    .filter(Boolean)
    .sort((left, right) => left.id.localeCompare(right.id));
}

/**
 * 获取知识点关联的题目节点：
 * - main：直接关联题目 + 其子知识点关联题目；
 * - sub：直接关联题目；
 * - question：返回 []。
 */
export function getRelatedQuestionNodes(graph, nodeId) {
  const node = findNodeById(graph, nodeId);
  if (!node || node.type === 'question') {
    return [];
  }

  const titleIds = new Set(
    graph.index.directQuestionIdsByKnowledgeId.get(node.knowledgeId) || [],
  );

  if (node.type === 'main') {
    const childIds = graph.index.childrenByMainId.get(node.knowledgeId) || [];
    for (const childId of childIds) {
      const childTitles =
        graph.index.directQuestionIdsByKnowledgeId.get(childId) || [];
      childTitles.forEach((titleId) => titleIds.add(titleId));
    }
  }

  return [...titleIds]
    .map((titleId) => graph.index.questionNodeByTitleId.get(titleId))
    .filter(Boolean)
    .sort((left, right) => left.id.localeCompare(right.id));
}
