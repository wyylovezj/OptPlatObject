<script setup>
/**
 * @author： 魏阳阳
 * @desc：应用系统网络访问关系拓扑可视化（ITSM 工单同步视图）
 * @date： 2026-11-23
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { getItsmBootstrap, getItsmSystemsList, getItsmTopology } from './api/itsmApi'
import { exportPoliciesLocal } from './utils/policyExport'
import { ACCESS_TYPES, DEFAULT_DIRECTION, DEFAULT_ENV, envLabel as toEnvLabel } from './constants.js'
import TopologyFilterBar from './components/TopologyFilterBar.vue'
import TopologyGraph from './components/TopologyGraph.vue'
import PolicyDetailTable from './components/PolicyDetailTable.vue'
import ItsmViewIcon from './components/ItsmViewIcon.vue'
import ItsmGuideDrawer from './components/ItsmGuideDrawer.vue'

// 初始化元数据（业务系统清单与默认中心系统）
const bootstrap = ref({
  systems: [],
  defaultSystem: '',
})

// 全局筛选条件（环境、方向为固定字典，默认全部）
const filters = ref({ system: '', env: DEFAULT_ENV, direction: DEFAULT_DIRECTION, hideCommon: false, keyword: '' })
// 中心系统的全量策略：后端按 system 一次取回，环境 / 方向 / 折叠公共基础 / 关键字均在前端过滤
const rawPolicies = ref([])
// rawPolicies 所属的中心系统：切换业务系统时等新数据回来再与 rawPolicies 原子切换，
// 避免“选中新系统 + 旧数据”的中间态被算成空列表，导致拓扑与表格先清空再重绘
const dataSystem = ref('')
const activeSystem = computed(() => dataSystem.value || filters.value.system)

// 业务系统元数据索引：公共基础折叠判定、节点编码/归属展示
const systemMap = computed(() => {
  const map = {}
  bootstrap.value.systems.forEach((item) => { map[item.name] = item })
  return map
})

// 关键字可反查字段：与后端 KEYWORD_FIELDS 保持一致
const KEYWORD_FIELDS = [
  'ticketId', 'businessSystem', 'env', 'accessType', 'initiator', 'initiatorSystem',
  'initiatorEnv', 'visit_ip_region', 'responder', 'responderSystem', 'responderEnv',
  'response_ip_region', 'port', 'description',
]
// 端口摘要最多展示个数，超出以 ... 收尾（与后端 PORT_SUMMARY_LIMIT 一致）
const PORT_SUMMARY_LIMIT = 3

function isCrossEnvPolicy(policy) {
  const from = policy.initiatorEnv
  const to = policy.responderEnv
  return Boolean(from && to && from !== to)
}

function uniqueList(values) {
  const result = []
  values.forEach((value) => {
    if (value && !result.includes(value)) result.push(value)
  })
  return result
}

function summarizePorts(rows, limit = PORT_SUMMARY_LIMIT) {
  const ports = []
  rows.forEach((policy) => {
    const raw = (policy.port || '').toUpperCase().replace(/TCP:|UDP:/g, '')
    raw.split(',').forEach((item) => {
      const port = item.trim()
      if (port && !ports.includes(port)) ports.push(port)
    })
  })
  return ports.length > limit ? `${ports.slice(0, limit).join(',')}...` : ports.join(',')
}

// 本地筛选：与后端 query_policies 口径一致（系统归属 → 环境 → 折叠公共基础 → 方向 → 关键字）
// center 取“已加载数据所属系统”，而不是筛选栏当前选中项，避免切换过程中出现空中间态
function filterPoliciesLocal(rows, current, systems, center) {
  const env = current.env && current.env !== 'all' ? current.env : ''
  // 历史数据兼容：旧的 test 编码归入集成测试（sit）
  const envOf = (code) => (code === 'test' ? 'sit' : code)
  const keyword = (current.keyword || '').trim().toLowerCase()
  return rows.filter((policy) => {
    if (policy.initiatorSystem !== center && policy.responderSystem !== center) return false
    // 跨环境策略只要任一端属于所选环境即保留
    if (env && envOf(policy.env) !== env && envOf(policy.initiatorEnv) !== env && envOf(policy.responderEnv) !== env) return false
    if (current.hideCommon) {
      const peer = policy.initiatorSystem === center ? policy.responderSystem : policy.initiatorSystem
      if (peer !== center && systems[peer]?.isCommon) return false
    }
    if (current.direction === 'in' && policy.responderSystem !== center) return false
    if (current.direction === 'out' && policy.initiatorSystem !== center) return false
    if (keyword) {
      const haystack = KEYWORD_FIELDS.map((field) => policy[field] || '').join(' ').toLowerCase()
      if (!haystack.includes(keyword)) return false
    }
    return true
  })
}

// 统计口径：匹配总数 / 应用互访 / 终端直连 / 跨环境异常
function buildSummaryLocal(rows) {
  let appCount = 0
  let fixedCount = 0
  let customCount = 0
  let crossCount = 0
  rows.forEach((policy) => {
    if (policy.accessType === '应用系统间访问') appCount += 1
    else if (policy.accessType === '固定终端访问') fixedCount += 1
    else if (policy.accessType === '自定义终端访问') customCount += 1
    if (isCrossEnvPolicy(policy)) crossCount += 1
  })
  return {
    total: rows.length,
    appCount,
    fixedCount,
    customCount,
    terminalCount: fixedCount + customCount,
    crossCount,
  }
}

function buildAppNodeLocal(group, side, systems) {
  const peerKey = side === 'inbound' ? 'initiatorSystem' : 'responderSystem'
  const envKey = side === 'inbound' ? 'initiatorEnv' : 'responderEnv'
  const system = group[0][peerKey]
  const meta = systems[system] || {}
  const peerEnvs = uniqueList(group.map((item) => item[envKey]))
  const crossCount = group.filter((item) => isCrossEnvPolicy(item)).length
  return {
    kind: 'app',
    system,
    code: meta.code || 'SYS',
    owner: meta.owner || '未知',
    isCommon: Boolean(meta.isCommon),
    count: group.length,
    ports: summarizePorts(group),
    hasCross: crossCount > 0,
    crossCount,
    peerEnv: peerEnvs[0] || '',
    peerEnvs,
  }
}

function buildTerminalNodeLocal(group, accessType) {
  const peerEnvs = uniqueList(group.map((item) => item.initiatorEnv))
  const crossCount = group.filter((item) => isCrossEnvPolicy(item)).length
  return {
    kind: 'terminal',
    accessType,
    label: accessType,
    count: group.length,
    ports: summarizePorts(group),
    hasCross: crossCount > 0,
    crossCount,
    peerEnv: peerEnvs[0] || '',
    peerEnvs,
  }
}

// 本地聚合左-中-右 DAG：与后端 build_graph 保持一致（终端聚合节点在前，应用节点按工单出现顺序）
function buildGraphLocal(center, rows, direction, systems) {
  const centerMeta = systems[center] || {}
  const inboundMap = new Map()
  const outboundMap = new Map()
  const selfPolicies = []
  const fixedPolicies = []
  const customPolicies = []

  rows.forEach((policy) => {
    if (policy.accessType === '固定终端访问') {
      fixedPolicies.push(policy)
      return
    }
    if (policy.accessType === '自定义终端访问') {
      customPolicies.push(policy)
      return
    }
    if (policy.initiatorSystem === center && policy.responderSystem === center) {
      selfPolicies.push(policy)
      return
    }
    if (policy.responderSystem === center) {
      const group = inboundMap.get(policy.initiatorSystem) || []
      group.push(policy)
      inboundMap.set(policy.initiatorSystem, group)
      return
    }
    if (policy.initiatorSystem === center) {
      const group = outboundMap.get(policy.responderSystem) || []
      group.push(policy)
      outboundMap.set(policy.responderSystem, group)
    }
  })

  const inbound = []
  if (direction !== 'out') {
    if (fixedPolicies.length) inbound.push(buildTerminalNodeLocal(fixedPolicies, '固定终端访问'))
    if (customPolicies.length) inbound.push(buildTerminalNodeLocal(customPolicies, '自定义终端访问'))
  }
  inboundMap.forEach((group) => inbound.push(buildAppNodeLocal(group, 'inbound', systems)))
  const outbound = []
  outboundMap.forEach((group) => outbound.push(buildAppNodeLocal(group, 'outbound', systems)))

  return {
    center: {
      system: center,
      code: centerMeta.code || 'SYS',
      owner: centerMeta.owner || '未知',
      isCommon: Boolean(centerMeta.isCommon),
    },
    inbound,
    outbound,
    self: selfPolicies.length
      ? {
          count: selfPolicies.length,
          ports: summarizePorts(selfPolicies),
          hasCross: selfPolicies.some((item) => isCrossEnvPolicy(item)),
        }
      : null,
  }
}

// 当前筛选下的明细：本地过滤，不请求接口
const policies = computed(() =>
  filterPoliciesLocal(rawPolicies.value, filters.value, systemMap.value, activeSystem.value)
)
// 统计摘要：由前端基于当前明细计算（与后端 build_summary 同口径）
const summary = computed(() => buildSummaryLocal(policies.value))
// 左-中-右 DAG：由前端聚合，切换环境/方向/折叠/关键字时无需请求后端
const graph = computed(() =>
  buildGraphLocal(activeSystem.value, policies.value, filters.value.direction, systemMap.value)
)

// 明细表当前 Tab 与已聚焦路线（支持多选，默认应用系统间访问）
const activeTab = ref(ACCESS_TYPES[0])
const selectedEdges = ref([])
// 视图模式：both 全部 / graph 仅拓扑 / table 仅明细（隐藏某一侧时另一侧占满剩余空间）
const VIEW_MODE_OPTIONS = [
  { value: 'both', label: '全部' },
  { value: 'graph', label: '仅拓扑图' },
  { value: 'table', label: '仅明细表' },
]
const viewMode = ref('both')
// 视图图标携带当前模式文案，悬停可看到“全部 / 仅拓扑图 / 仅明细表”
const viewModeLabel = computed(
  () => VIEW_MODE_OPTIONS.find((item) => item.value === viewMode.value)?.label || '视图类型'
)
// 实际渲染模式：立即切换，配合逐帧高度动画完成推拉
const renderMode = ref('both')
// 动画过程中两个面板都保持渲染，用逐帧高度变化推挤对方
const animating = ref(false)
// 明细表内搜索框：仅明细表可见、且不在视图切换动画中时展示（动画期间插入会挤压表格内容）
const showTableSearch = computed(() => !animating.value && renderMode.value !== 'graph')
const graphStyle = ref({})
const detailStyle = ref({})
const viewBusy = ref(false)
const graphNaturalHeight = ref(0)
// 拓扑图是否铺满高度：动画期间沿用切换前状态，结束后再切换，避免内部 el-scrollbar 瞬间改布局而跳动
const graphFill = ref(false)
let viewFrame = null

const pageRef = ref(null)
const graphCardRef = ref(null)
const detailCardRef = ref(null)

// 页面纵向间距（与 .itsm-topology-page 的 gap 保持一致）
const PANEL_GAP = 12
// 视图切换动画时长（毫秒）
const VIEW_ANIM_MS = 320

// ===== 顶部页头：默认收起，悬停展开 =====
const headerOpen = ref(false)
// 业务系统下拉是否展开（下拉面板挂在 body 上，展开时不能自动收起页头）
const systemsOpen = ref(false)
let headerTimer = null

function openHeader() {
  clearTimeout(headerTimer)
  headerOpen.value = true
}

function closeHeaderSoon() {
  clearTimeout(headerTimer)
  if (systemsOpen.value) return
  headerTimer = setTimeout(() => {
    headerOpen.value = false
  }, 160)
}

// ===== 拓扑图 / 明细表高度拖拽分隔条 =====
const SPLIT_MIN = 200
const DEFAULT_GRAPH_SHARE = 2 / 3
const DEFAULT_ZOOM_PERCENT = 80
const splitRatio = ref(DEFAULT_GRAPH_SHARE)
const splitDragging = ref(false)
// 拖拽期间用显式像素高度（与鼠标 1:1 跟手），结束后再转回 flex 比例
const splitHeights = ref(null)
const showSplitHandle = computed(() => renderMode.value === 'both')
const graphRef = ref(null)
let splitMoveHandler = null
let splitUpHandler = null

// 双栏且非动画时，卡片按比例分配高度；动画/单栏模式沿用原样式
const graphCardStyle = computed(() => {
  if (Object.keys(graphStyle.value).length) return graphStyle.value
  if (renderMode.value !== 'both' || animating.value) return {}
  if (splitHeights.value) {
    return {
      flex: '0 0 auto',
      boxSizing: 'border-box',
      height: `${splitHeights.value.graph}px`,
      minHeight: `${SPLIT_MIN}px`,
    }
  }
  return { flex: `${splitRatio.value} 1 0`, minHeight: `${SPLIT_MIN}px` }
})

const detailCardStyle = computed(() => {
  if (Object.keys(detailStyle.value).length) return detailStyle.value
  if (renderMode.value !== 'both' || animating.value) return {}
  if (splitHeights.value) {
    return {
      flex: '0 0 auto',
      boxSizing: 'border-box',
      height: `${splitHeights.value.detail}px`,
      minHeight: `${SPLIT_MIN}px`,
    }
  }
  return { flex: `${1 - splitRatio.value} 1 0`, minHeight: `${SPLIT_MIN}px` }
})

// 拖拽光标：取页面主题定义的 SVG 光标（蓝紫双向箭头），拖拽中同步给 body
function splitCursor() {
  const el = pageRef.value
  const value = el ? getComputedStyle(el).getPropertyValue('--split-drag-cursor').trim() : ''
  return value || 'ns-resize'
}

// 拖拽分隔条：向上拖→拓扑变小、明细变大；向下拖→拓扑变大、明细变小
function startSplitDrag(event) {
  if (viewBusy.value || animating.value || renderMode.value !== 'both') return
  const graphEl = graphCardRef.value?.$el
  const detailEl = detailCardRef.value?.$el
  if (!graphEl || !detailEl) return
  const startY = event.clientY
  const graphRect = graphEl.getBoundingClientRect()
  const detailRect = detailEl.getBoundingClientRect()
  const total = graphRect.height + detailRect.height
  // 两侧都要能放下最小高度（SPLIT_MIN）才允许拖拽
  if (total <= SPLIT_MIN * 2) return
  const startGraph = graphRect.height
  // 记录最后一次拖拽位置，结束后换算成比例
  let lastGraphH = startGraph
  splitDragging.value = true

  const onMove = (ev) => {
    const delta = ev.clientY - startY
    const graphH = Math.min(Math.max(startGraph + delta, SPLIT_MIN), total - SPLIT_MIN)
    lastGraphH = graphH
    splitRatio.value = graphH / total
    // 拖拽期间直接写像素高度：鼠标移动多少，分隔条就移动多少，不被 flex/min-height 二次换算
    splitHeights.value = {
      graph: Math.round(graphH),
      detail: Math.max(SPLIT_MIN, Math.round(total - graphH)),
    }
    // 高度 → 自动缩放：默认 2:1 高度对应 80%，限制在 50~80（拖拽时最大不超过默认 80%）
    const defaultGraphH = total * DEFAULT_GRAPH_SHARE
    const percent = Math.round((graphH / defaultGraphH) * DEFAULT_ZOOM_PERCENT)
    graphRef.value?.setZoomPercent?.(Math.min(DEFAULT_ZOOM_PERCENT, Math.max(50, percent)))
  }

  const onUp = () => {
    if (splitMoveHandler) window.removeEventListener('mousemove', splitMoveHandler)
    if (splitUpHandler) {
      window.removeEventListener('mouseup', splitUpHandler)
      window.removeEventListener('blur', splitUpHandler)
    }
    splitMoveHandler = null
    splitUpHandler = null
    splitDragging.value = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    // 先固化为比例，再清掉像素高度，回到 flex 时高度不变、不会跳
    splitRatio.value = lastGraphH / total
    splitHeights.value = null
    nextTick(() => {
      measureGraphNatural()
      graphRef.value?.centerOnCenterNode?.()
    })
  }

  splitMoveHandler = onMove
  splitUpHandler = onUp
  document.body.style.cursor = splitCursor()
  document.body.style.userSelect = 'none'
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
  // 拖拽过程中窗口失焦时也要收尾，避免分隔条停在拖拽态
  window.addEventListener('blur', onUp)
}

function stopViewTimer() {
  if (viewFrame) {
    cancelAnimationFrame(viewFrame)
    viewFrame = null
  }
}

function measureGraphNatural() {
  const natural = computeGraphNatural()
  if (natural > 0) graphNaturalHeight.value = natural
}

// 双栏模式下的拓扑卡片“自然高度”：与明细卡片平分可用高度（与 CSS flex:1 一致）；
// 仅拓扑/仅明细切换时据此做高度动画，避免回到双栏后高度不一致
function computeGraphNatural() {
  const el = graphCardRef.value?.$el
  const page = pageRef.value
  if (!el) return 0
  const cardRect = el.getBoundingClientRect()
  // 隐藏状态下（仅拓扑 / 仅明细切换瞬间）不能量尺寸，交给缓存值
  if (!cardRect.width || !cardRect.height) return 0
  const pageRect = page ? page.getBoundingClientRect() : null
  if (pageRect) {
    // 双栏布局下按 splitRatio（默认 2:1）分配“卡片区总高 − 中间 gap”
    const available = Math.max(0, pageRect.bottom - cardRect.top)
    if (available > 0) {
      return Math.max(SPLIT_MIN + 20, Math.round((available - PANEL_GAP) * splitRatio.value))
    }
  }
  // 兜底：按卡片内容估算
  const header = el.querySelector('.el-card__header')
  const body = el.querySelector('.graph-body')
  if (!header || !body) return 0
  const headerH = header.getBoundingClientRect().height
  const canvas = body.querySelector('.graph-canvas')
  const emptyBox = body.querySelector('.graph-empty')
  if (!headerH || (!canvas && !emptyBox)) return 0
  const contentH = Math.min((canvas || emptyBox).getBoundingClientRect().height, 430)
  const legend = body.querySelector('.graph-legend')
  const legendH = legend ? legend.getBoundingClientRect().height : 0
  const total = headerH + contentH + legendH + 2
  return total > 2 ? total : 0
}

function handleViewResize() {
  syncViewThumb()
  measureGraphNatural()
}

// 视图切换：隐藏侧与占位侧用同一段高度过渡同步推拉
async function handleViewMode(mode) {
  if (viewBusy.value || mode === viewMode.value) return
  if (!VIEW_MODE_OPTIONS.some((item) => item.value === mode)) return
  stopViewTimer()

  const pageEl = pageRef.value
  const graphEl = graphCardRef.value?.$el
  const detailEl = detailCardRef.value?.$el
  if (!pageEl || !graphEl || !detailEl) {
    viewMode.value = mode
    renderMode.value = mode
    return
  }

  viewMode.value = mode
  viewBusy.value = true
  // 视图切换时清掉拖拽期间的像素高度，改由动画/比例接管
  splitHeights.value = null

  // 测量当前几何
  const pageRect = pageEl.getBoundingClientRect()
  const graphRect = graphEl.getBoundingClientRect()
  const detailRect = detailEl.getBoundingClientRect()
  const graphVisible = renderMode.value !== 'table'
  const detailVisible = renderMode.value !== 'graph'
  const slotTop = graphVisible ? graphRect.top : detailRect.top
  const available = Math.max(0, pageRect.bottom - slotTop)
  const graphStart = graphVisible ? graphRect.height : 0
  const detailStart = detailVisible ? detailRect.height : 0

  // 动画期间保持切换前的铺满状态，结束后再放回：避免内部拓扑布局在动画开头/结尾瞬间跳变
  const fillBefore = graphFill.value
  renderMode.value = mode
  animating.value = true
  graphFill.value = fillBefore || mode === 'graph'

  // 收起/展开时用负外边距抵掉页面 flex gap：
  // 卡片隐藏后两侧 gap 会从 24px 变成 12px，若不补偿，动画结束隐藏面板时整体会突跳 12px
  const marginStart = graphStart === 0 ? -PANEL_GAP : 0

  // 用 box-sizing: border-box 统一按“外框高度”计算，保证动画首尾与最终布局完全一致
  graphStyle.value = {
    flex: '0 0 auto',
    boxSizing: 'border-box',
    height: `${graphStart}px`,
    marginBottom: `${marginStart}px`,
  }
  detailStyle.value = {
    flex: '0 0 auto',
    boxSizing: 'border-box',
    height: `${detailStart}px`,
  }

  await nextTick()

  // 卡片此时已可见：按内容重算自然高度，避免在其它视图下改数据后缓存过期导致收尾跳动
  const graphNatural = computeGraphNatural() || graphNaturalHeight.value || graphRect.height || 430

  let graphEnd = 0
  let detailFrom = detailStart
  let detailEnd = 0
  if (mode === 'graph') {
    // 拓扑图向下长高，把访问类型组件推出可视区（明细高度保持不变，只被推下）
    graphEnd = available
    detailFrom = detailStart || available
    detailEnd = detailFrom
  } else if (mode === 'table') {
    // 访问类型组件向上展开，把拓扑图挤扁
    graphEnd = 0
    detailFrom = detailStart || available
    detailEnd = available
  } else {
    // 恢复双栏：拓扑图长/缩到默认高度，明细同步推/挤到默认位置
    graphEnd = graphNatural
    detailFrom = detailStart || Math.max(0, available - graphEnd - PANEL_GAP)
    detailEnd = Math.max(0, available - graphEnd - PANEL_GAP)
  }
  const marginEnd = graphEnd === 0 ? -PANEL_GAP : 0

  // 修正起始帧：隐藏的明细卡片此时在视口外，调整高度不会可见
  detailStyle.value = {
    flex: '0 0 auto',
    boxSizing: 'border-box',
    height: `${detailFrom}px`,
  }

  const startAt = performance.now()
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2)
  const lerp = (from, to, t) => from + (to - from) * t

  const finish = () => {
    viewFrame = null
    animating.value = false
    graphStyle.value = {}
    detailStyle.value = {}
    graphFill.value = renderMode.value === 'graph'
    viewBusy.value = false
    nextTick(() => measureGraphNatural())
  }

  // 逐帧驱动高度：不依赖 CSS transition，高度一定逐步变化，不会直接跳到目标值
  const step = (now) => {
    const t = Math.min(1, (now - startAt) / VIEW_ANIM_MS)
    const progress = easeInOut(t)
    graphStyle.value = {
      flex: '0 0 auto',
      boxSizing: 'border-box',
      height: `${lerp(graphStart, graphEnd, progress)}px`,
      marginBottom: `${lerp(marginStart, marginEnd, progress)}px`,
    }
    detailStyle.value = {
      flex: '0 0 auto',
      boxSizing: 'border-box',
      height: `${lerp(detailFrom, detailEnd, progress)}px`,
    }
    if (t < 1) {
      viewFrame = requestAnimationFrame(step)
    } else {
      finish()
    }
  }
  viewFrame = requestAnimationFrame(step)
}

// 视图切换按钮的滑动选中块
const viewSwitchRef = ref(null)
const viewThumb = ref({ left: 0, width: 0 })

function syncViewThumb() {
  const group = viewSwitchRef.value
  if (!group) return
  const buttons = group.querySelectorAll('.view-switch-btn')
  const index = VIEW_MODE_OPTIONS.findIndex((item) => item.value === viewMode.value)
  const button = buttons[index >= 0 ? index : 0]
  viewThumb.value = button
    ? { left: button.offsetLeft, width: button.offsetWidth }
    : { left: 0, width: 0 }
}

watch(viewMode, () => syncViewThumb(), { flush: 'post' })

// 双栏模式下数据更新/加载完成后重新记录拓扑卡片自然高度
watch(graph, () => {
  nextTick(() => measureGraphNatural())
})

let viewSwitchObserver = null
onMounted(() => {
  syncViewThumb()
  measureGraphNatural()
  if (typeof ResizeObserver !== 'undefined') {
    viewSwitchObserver = new ResizeObserver(syncViewThumb)
    if (viewSwitchRef.value) viewSwitchObserver.observe(viewSwitchRef.value)
  }
  window.addEventListener('resize', handleViewResize)
})
onBeforeUnmount(() => {
  stopViewTimer()
  clearProgressTimers()
  clearTimeout(headerTimer)
  if (splitMoveHandler) window.removeEventListener('mousemove', splitMoveHandler)
  if (splitUpHandler) {
    window.removeEventListener('mouseup', splitUpHandler)
    window.removeEventListener('blur', splitUpHandler)
  }
  if (viewSwitchObserver) viewSwitchObserver.disconnect()
  window.removeEventListener('resize', handleViewResize)
  // 拖拽中卸载时恢复全局样式
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
})
// 加载态（初始即为 true，避免首帧闪现空态占位，直接展示加载遮罩）
const loading = ref(true)
// 是否已完成首次数据加载：完成后统计值不再回退为 "-"，仅原地更新数字
const hasLoaded = ref(false)
const exportLoading = ref('')
// 操作指南抽屉（页面内嵌操作说明）
const guideVisible = ref(false)
// 页头图标按钮的悬停提示：与拓扑图应用卡片同一套视觉，跟随鼠标
const headerTip = ref({ visible: false, text: '', x: 0, y: 0 })

// 提示框水平居中于鼠针下方（样式里配合 translateX(-50%)），并限制在视口内
function headerTipPoint(event) {
  const half = 46
  return {
    x: Math.min(Math.max(event.clientX, half), window.innerWidth - half),
    y: Math.min(event.clientY + 18, window.innerHeight - 34),
  }
}

function showHeaderTip(event, text) {
  headerTip.value = { visible: true, text, ...headerTipPoint(event) }
}

function moveHeaderTip(event) {
  if (!headerTip.value.visible) return
  headerTip.value = { ...headerTip.value, ...headerTipPoint(event) }
}

function hideHeaderTip() {
  if (!headerTip.value.visible) return
  headerTip.value = { ...headerTip.value, visible: false }
}

// 当前环境标签（展示在中心节点角标）
const currentEnvLabel = computed(() => toEnvLabel(filters.value.env))

// 是否存在可展示的拓扑数据（默认系统 / 筛选后）
const hasData = computed(() => summary.value.total > 0)

// 统计胶囊数值：首次加载前显示 "-"；加载中保留上一次结果，仅更新数字，避免胶囊宽度变化引起跳动
function statNumber(value) {
  if (!hasLoaded.value || value === null || value === undefined) return '-'
  return value
}

// 路线唯一标识：应用系统间按“发起方|响应方”，终端聚合与内部互访按类型
function edgeKey(edge) {
  if (!edge) return ''
  return edge.type === 'app' ? `app|${edge.from}|${edge.to}` : edge.type
}

// 当前 Tab + 已选路线下的明细（表格展示与导出共用同一口径）
function filterRowsByTabAndSelection(rows, tab, edges, center) {
  const list = rows.filter((item) => item.accessType === tab)
  if (!edges.length) return list
  if (tab === ACCESS_TYPES[0]) {
    const appPairs = new Set(
      edges.filter((edge) => edge.type === 'app').map((edge) => `${edge.from}|${edge.to}`)
    )
    const hasSelf = edges.some((edge) => edge.type === 'self')
    if (!appPairs.size && !hasSelf) return []
    return list.filter((item) => {
      if (appPairs.has(`${item.initiatorSystem}|${item.responderSystem}`)) return true
      return hasSelf && item.initiatorSystem === center && item.responderSystem === center
    })
  }
  const type = tab === ACCESS_TYPES[1] ? 'fixed' : tab === ACCESS_TYPES[2] ? 'custom' : ''
  return type && edges.some((edge) => edge.type === type) ? list : []
}

// 当前 Tab + 已选路线下的明细（导出直接使用这份数据，不再请求后端）
const currentRows = computed(() =>
  filterRowsByTabAndSelection(policies.value, activeTab.value, selectedEdges.value, activeSystem.value)
)

// 请求序号：筛选快速切换时丢弃过期响应
let requestSeq = 0

// ===== 顶部加载光条：切换业务系统时显示，100% 与数据切换同一 tick =====
const progress = ref({ active: false, percent: 0 })
// 请求发出后的起始进度
const PROGRESS_START = 8
// 下载完成（收到完整报文）时最多到 92%，最后 8% 留给解析与渲染收尾
const PROGRESS_NET_MAX = 92
// 光条 92% → 100% 的过渡时长（与 CSS transition 保持一致）
const PROGRESS_FULL_MS = 200
let progressCreepTimer = null
let progressHideTimer = null

function clearProgressTimers() {
  if (progressCreepTimer) {
    clearTimeout(progressCreepTimer)
    progressCreepTimer = null
  }
  if (progressHideTimer) {
    clearTimeout(progressHideTimer)
    progressHideTimer = null
  }
}

// 拿不到 Content-Length（无法算真实比例）时的兜底：缓慢逼近 60%，不冒充真实进度
function creepProgress() {
  progressCreepTimer = setTimeout(() => {
    if (!progress.value.active || progress.value.percent >= 60) return
    progress.value = { active: true, percent: progress.value.percent + 1.5 }
    creepProgress()
  }, 160)
}

function startProgress() {
  clearProgressTimers()
  progress.value = { active: true, percent: PROGRESS_START }
  creepProgress()
}

// 真实下载进度：按已下载字节 / 总字节换算到 8% ~ 92%
function applyDownloadProgress(event, seq) {
  if (seq !== requestSeq) return
  const total = event?.total || 0
  const loaded = event?.loaded || 0
  if (!total) return
  clearProgressTimers()
  const ratio = Math.min(1, loaded / total)
  const percent = PROGRESS_START + ratio * (PROGRESS_NET_MAX - PROGRESS_START)
  // 避免因兜底递增或事件乱序导致进度回退
  if (percent <= progress.value.percent) return
  progress.value = { active: true, percent }
}

// 数据已进入内存：同一 tick 把光条置 100%，保证“看到 100% 时数据已就绪”
function completeProgress(seq) {
  if (seq !== requestSeq) return
  clearProgressTimers()
  progress.value = { active: true, percent: 100 }
  progressHideTimer = setTimeout(() => {
    if (seq !== requestSeq) return
    progress.value = { active: false, percent: 0 }
  }, PROGRESS_FULL_MS)
}

// 失败/取消：不假装到 100%，直接淡出
function abortProgress() {
  clearProgressTimers()
  progress.value = { active: false, percent: 0 }
}

async function loadTopology() {
  const seq = ++requestSeq
  const targetSystem = filters.value.system
  startProgress()
  try {
    // 只按中心系统取全量数据（全部环境/全部方向/不折叠）；其余筛选条件改由前端本地过滤
    const response = await getItsmTopology(
      { system: targetSystem },
      (event) => applyDownloadProgress(event, seq)
    )
    if (seq !== requestSeq) return
    if (response.status !== 'success') throw new Error(response.message || '查询失败')
    // 数据与中心系统一次性切换（同一 tick 只触发一次渲染）：
    // 避免“选中新系统 + 旧数据”被算成空列表，导致拓扑/表格先清空重绘
    rawPolicies.value = (response.data || {}).policies || []
    dataSystem.value = targetSystem
    hasLoaded.value = true
    // 与数据切换同一 tick：光条到 100% 的这一刻，页面数据已经是新的
    completeProgress(seq)
  } catch (error) {
    if (seq !== requestSeq) return
    ElMessage.error('拓扑数据加载失败：' + error.message)
    abortProgress()
    // 失败回退到已加载的系统，避免筛选栏与数据不一致
    if (dataSystem.value) filters.value = { ...filters.value, system: dataSystem.value }
  }
}

// 业务系统下拉展开：拉取最新系统清单（清单可能在 ITSM 侧新增或下线）
const systemsLoading = ref(false)
async function handleSystemsOpen(visible) {
  systemsOpen.value = Boolean(visible)
  if (visible) {
    // 下拉展开时保持页头展开，避免面板挂到 body 后触发出页头收起
    openHeader()
  } else {
    closeHeaderSoon()
  }
  if (!visible || systemsLoading.value) return
  systemsLoading.value = true
  try {
    const response = await getItsmSystemsList()
    if (response.status !== 'success') return
    const data = response.data || {}
    const list = data.systems || []
    if (!list.length) return
    const defaultSystem = data.defaultSystem || bootstrap.value.defaultSystem
    // 清单没有变化时不替换对象，避免无意义地重算 systemMap / 拓扑 / 表格
    const changed = list.length !== bootstrap.value.systems.length
      || list.some((item, index) => {
        const prev = bootstrap.value.systems[index] || {}
        return prev.name !== item.name || prev.code !== item.code
          || prev.owner !== item.owner || Boolean(prev.isCommon) !== Boolean(item.isCommon)
      })
    if (changed || defaultSystem !== bootstrap.value.defaultSystem) {
      bootstrap.value = { systems: list, defaultSystem }
    }
    // 当前选中系统已不在最新清单：回落到默认系统并重新取数
    if (!list.some((item) => item.name === filters.value.system)) {
      filters.value = { ...filters.value, system: defaultSystem || list[0].name }
      selectedEdges.value = []
      loadTopology()
    }
  } catch {
    // 清单刷新失败不影响当前页面数据
  } finally {
    systemsLoading.value = false
  }
}

// 筛选是否与当前一致：重复点击同一环境/方向时不重发请求，避免加载态导致布局闪动
function isSameFilters(next) {
  const current = filters.value
  return ['system', 'env', 'direction', 'hideCommon', 'keyword'].every(
    (key) => (next[key] ?? '') === (current[key] ?? '')
  )
}

// 筛选变化：环境/方向/折叠/关键字均只更新本地条件，不请求接口；仅在切换中心系统时重新拉取该系统全量数据
function applyFilters(next) {
  if (isSameFilters(next)) return
  const systemChanged = next.system !== filters.value.system
  filters.value = next
  selectedEdges.value = []
  if (systemChanged) loadTopology()
}

// 点击连线/条数角标：多选切换（再次点击已选中路线则取消）
function handleSelectEdge(edge) {
  const key = edgeKey(edge)
  if (selectedEdges.value.some((item) => edgeKey(item) === key)) {
    selectedEdges.value = selectedEdges.value.filter((item) => edgeKey(item) !== key)
    return
  }
  selectedEdges.value = [...selectedEdges.value, edge]
  const [appTab, fixedTab, customTab] = ACCESS_TYPES
  if (edge.type === 'fixed') activeTab.value = fixedTab || activeTab.value
  else if (edge.type === 'custom') activeTab.value = customTab || activeTab.value
  else activeTab.value = appTab || activeTab.value
}

// 逐条清除已选路线（组合链路会同时移除其上游/下游路线）
function handleRemoveRoutes(keys) {
  if (!Array.isArray(keys) || !keys.length) return
  const removed = new Set(keys)
  selectedEdges.value = selectedEdges.value.filter((edge) => !removed.has(edgeKey(edge)))
}

// 点击左右系统节点：下钻切换中心系统
function handleDrillSystem(system) {
  if (!system || system === filters.value.system) return
  applyFilters({ ...filters.value, system })
}

// 手动切换明细 Tab：保留已选路线（图表高亮不变，表格只展示当前 Tab 命中的路线）
function handleTabChange(tab) {
  activeTab.value = tab
}

// 重置视图：恢复默认系统 + 全部环境 + 全部方向 + 应用系统间访问，并重新请求接口刷新数据
async function handleReset() {
  const defaultSystem = bootstrap.value.defaultSystem || bootstrap.value.systems[0]?.name || ''
  // 直接重置筛选与选择（不走 applyFilters 的“条件相同则不请求”短路）
  filters.value = {
    system: defaultSystem,
    env: DEFAULT_ENV,
    direction: DEFAULT_DIRECTION,
    hideCommon: false,
    keyword: '',
  }
  selectedEdges.value = []
  activeTab.value = ACCESS_TYPES[0]
  // 恢复默认高度比例（2:1）与默认缩放（80%）
  splitRatio.value = DEFAULT_GRAPH_SHARE
  graphRef.value?.setZoomPercent?.(DEFAULT_ZOOM_PERCENT)
  // 重置后重新拉取该系统的全量明细，确保看到的是接口最新数据
  await loadTopology()
}

// 导出当前筛选结果（CSV / Excel）：直接使用本地已筛选的数据，不再请求后端
function handleExport(format) {
  if (exportLoading.value) return
  const rows = currentRows.value
  if (!rows.length) {
    ElMessage.warning('当前筛选结果为空，无可导出数据')
    return
  }
  exportLoading.value = format
  try {
    const ok = exportPoliciesLocal({
      policies: rows,
      // 用数据所属系统（而非切换中的选择项），保证文件名与导出内容一致
      system: activeSystem.value,
      env: filters.value.env,
      tabLabel: activeTab.value,
      format,
    })
    if (ok) ElMessage.success(`导出${format === 'xlsx' ? 'Excel' : 'CSV'}成功`)
  } catch (error) {
    ElMessage.error('导出失败：' + error.message)
  } finally {
    exportLoading.value = ''
  }
}

onMounted(async () => {
  loading.value = true
  try {
    const response = await getItsmBootstrap()
    if (response.status !== 'success') throw new Error(response.message || '初始化失败')
    const data = response.data || {}
    bootstrap.value = {
      systems: data.systems || [],
      defaultSystem: data.defaultSystem || '',
    }
    // 初始化接口已返回默认系统在「全部环境 / 全部方向」下的全量明细，环境与方向改由前端过滤
    const topology = data.topology || {}
    rawPolicies.value = topology.policies || []
    const initialSystem = bootstrap.value.defaultSystem || bootstrap.value.systems[0]?.name || ''
    dataSystem.value = initialSystem
    filters.value = {
      system: initialSystem,
      env: DEFAULT_ENV,
      direction: DEFAULT_DIRECTION,
      hideCommon: false,
      keyword: '',
    }
    activeTab.value = ACCESS_TYPES[0]
    hasLoaded.value = true
  } catch (error) {
    ElMessage.error('页面初始化失败：' + error.message)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <div ref="pageRef" class="itsm-topology-page" :class="{ 'is-table-hidden': graphFill }">
    <!-- 页面头部 -->
    <!-- 顶部区域（页头 + 筛选栏）：浮层悬浮在拓扑图上方，展开不挤压内容；默认收起 -->
    <div class="page-top" :class="{ 'is-open': headerOpen }" @mouseleave="closeHeaderSoon">
      <div class="page-handle" aria-hidden="true" @mouseenter="openHeader">
        <span class="page-handle-grip"></span>
      </div>
      <div class="page-top-inner">
    <div class="page-header">
      <!-- 切换业务系统时的顶部加载光条：放在卡片内部，由卡片圆角裁切，两端与卡片弧线贴合 -->
      <div class="page-progress" :class="{ 'is-active': progress.active }" aria-hidden="true">
        <div class="page-progress-bar" :style="{ width: `${progress.percent}%` }"></div>
      </div>
      <div class="page-header-left">
        <div class="page-header-icon">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3" />
            <circle cx="4" cy="6" r="2" />
            <circle cx="4" cy="18" r="2" />
            <circle cx="20" cy="6" r="2" />
            <circle cx="20" cy="18" r="2" />
            <line x1="6" y1="7" x2="9.5" y2="10" />
            <line x1="6" y1="17" x2="9.5" y2="14" />
            <line x1="14.5" y1="10" x2="18" y2="7" />
            <line x1="14.5" y1="14" x2="18" y2="17" />
          </svg>
        </div>
        <div class="page-header-text">
          <div class="page-title-row">
            <span class="page-title">应用系统网络访问关系拓扑</span>
            <span class="page-badge">ITSM 工单同步视图</span>
          </div>
          <span class="page-subtitle">基于 CMDB 网络访问关系表，呈现系统间、终端与跨环境的访问策略</span>
        </div>
      </div>
      <!-- 操作区不随查询 loading 变化：避免切换业务系统时按钮禁用态闪烁/重渲染 -->
      <div class="page-header-right" v-memo="[exportLoading, viewMode, viewBusy, viewThumb]">
        <!-- ① 视图控制：图标 + 分段开关（尺寸与其他控件对齐） -->
        <ItsmViewIcon :mode="viewMode" :size="20" :title="`视图类型：${viewModeLabel}`" />
        <div ref="viewSwitchRef" class="view-switch" role="group" aria-label="视图切换">
          <span
            class="view-thumb"
            :class="{ 'is-ready': viewThumb.width > 0 }"
            :style="{ transform: `translateX(${viewThumb.left}px)`, width: `${viewThumb.width}px` }"
          ></span>
          <button
            v-for="item in VIEW_MODE_OPTIONS"
            :key="item.value"
            type="button"
            class="view-switch-btn"
            :class="{ active: viewMode === item.value }"
            :disabled="viewBusy"
            @click="handleViewMode(item.value)"
          >{{ item.label }}</button>
        </div>

        <span class="header-divider" aria-hidden="true"></span>

        <!-- ② 操作：重置（次要）+ 导出（主操作） -->
        <button type="button" class="ghost-btn ghost-btn--muted" @click="handleReset">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
          <span>重置视图</span>
        </button>

        <div class="export-group">
          <el-button class="export-seg" :loading="exportLoading === 'csv'" :disabled="Boolean(exportLoading)" @click="handleExport('csv')">
            <!-- Office CSV 文件图标：白纸 + 绿色色带 + CSV -->
            <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
              <path d="M4.2 1.6h6.3l3.9 3.8v10a1.4 1.4 0 0 1-1.4 1.4H4.2a1.4 1.4 0 0 1-1.4-1.4V3a1.4 1.4 0 0 1 1.4-1.4z" fill="#fff" stroke="#c9ced6" stroke-width="0.9" />
              <path d="M10.5 1.6v3.8h3.9" fill="#eef1f4" stroke="#c9ced6" stroke-width="0.9" />
              <rect x="2.2" y="10.5" width="13" height="6.6" rx="0.8" fill="#107C41" />
              <text x="8.7" y="15.3" text-anchor="middle" font-size="3.9" font-weight="700" fill="#fff" font-family="Arial, Helvetica, sans-serif">CSV</text>
            </svg>
            <span>导出 CSV</span>
          </el-button>
          <el-button class="export-seg" :loading="exportLoading === 'xlsx'" :disabled="Boolean(exportLoading)" @click="handleExport('xlsx')">
            <!-- Office Excel 图标：绿色应用块 + 白色 X -->
            <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
              <rect x="1.6" y="1.6" width="14.8" height="14.8" rx="2.6" fill="#107C41" />
              <path d="M5.4 5.4 L12.6 12.6 M12.6 5.4 L5.4 12.6" stroke="#fff" stroke-width="1.7" stroke-linecap="round" />
            </svg>
            <span>导出 Excel</span>
          </el-button>
        </div>

        <span class="header-divider" aria-hidden="true"></span>

        <!-- ③ 帮助入口：书籍图标按钮，悬停提示与拓扑卡片同款 -->
        <button
          type="button"
          class="ghost-btn ghost-btn--icon"
          aria-label="操作指南"
          @mouseenter="showHeaderTip($event, '操作指南')"
          @mousemove="moveHeaderTip"
          @mouseleave="hideHeaderTip"
          @click="guideVisible = true"
        >
          <svg viewBox="0 0 18 18" width="25" height="25" aria-hidden="true">
            <defs>
              <linearGradient id="itsm-guide-grad" x1="0" y1="0" x2="1" y2="1">
                <stop stop-color="#5B7FFF" />
                <stop offset="0.55" stop-color="#8B5CF6" />
                <stop offset="1" stop-color="#C084FC" />
              </linearGradient>
            </defs>
            <rect x="0.5" y="0.5" width="17" height="17" rx="5.2" fill="url(#itsm-guide-grad)" />
            <!-- 翻开的书：指南的具象符号 -->
            <path d="M4.2 5.7c1.7-.7 3.3-.3 4.8.7 1.5-1 3.1-1.4 4.8-.7v7.3c-1.7-.7-3.3-.3-4.8.7-1.5-1-3.1-1.4-4.8-.7z" fill="none" stroke="#fff" stroke-width="1.1" stroke-linejoin="round" />
            <path d="M9 6.4v7.3" stroke="#fff" stroke-width="1.1" stroke-linecap="round" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 全局筛选控制栏 -->
    <TopologyFilterBar
      :model-value="filters"
      :systems="bootstrap.systems"
      @change="applyFilters"
      @systems-open="handleSystemsOpen"
    />
      </div>
    </div>

    <!-- 拓扑可视化区 -->
    <el-card
      ref="graphCardRef"
      v-show="animating || renderMode !== 'table'"
      class="graph-card"
      :style="graphCardStyle"
      shadow="never"
    >
      <template #header>
        <div class="graph-header">
          <div class="graph-title">
            <span class="graph-title-main">
              <ItsmViewIcon mode="graph" :size="20" title="系统访问拓扑图" />
              <span class="graph-title-text">系统访问拓扑图</span>
            </span>
            <span class="graph-hint">点击连线或卡片右上角角标聚焦明细（可多选，再次点击取消）；点击左右系统节点下钻；点击终端聚合节点切换终端页签；点击中心系统恢复全部路线</span>
          </div>
          <div class="stats-pills">
            <span class="stat-pill">匹配策略总计 <strong>{{ statNumber(summary.total) }}</strong><span class="stat-unit">条</span></span>
            <span class="stat-pill">应用互访 <strong>{{ statNumber(summary.appCount) }}</strong><span class="stat-unit">条</span></span>
            <span class="stat-pill">终端直连 <strong>{{ statNumber(summary.terminalCount) }}</strong><span class="stat-unit">条</span></span>
            <span class="stat-pill" :class="{ danger: summary.crossCount > 0 }">
              跨环境访问 <strong>{{ statNumber(summary.crossCount) }}</strong><span class="stat-unit">条</span>
            </span>
          </div>
        </div>
      </template>
      <div class="graph-body" v-loading="loading" element-loading-text="拓扑加载中...">
        <TopologyGraph
          ref="graphRef"
          :graph="graph"
          :selected-edges="selectedEdges"
          :env-label="currentEnvLabel"
          :env-code="filters.env"
          :hide-common="filters.hideCommon"
          :fill="graphFill"
          :suspend-center="splitDragging"
          :empty="hasLoaded && !hasData"
          @select-edge="handleSelectEdge"
          @drill-system="handleDrillSystem"
          @clear-focus="selectedEdges = []"
          @remove-routes="handleRemoveRoutes"
        />
      </div>
    </el-card>

    <!-- 高度拖拽分隔条：仅“全部”视图可用，向上拖减小拓扑/加大明细，向下拖反之 -->
    <div
      class="split-handle"
      :class="{ 'is-active': splitDragging, 'is-hidden': !showSplitHandle }"
      role="separator"
      aria-orientation="horizontal"
      aria-label="拖拽调整拓扑图与明细表高度"
      @mousedown.prevent="startSplitDrag"
    >
      <span class="split-grip" aria-hidden="true"></span>
    </div>

    <!-- 分类型策略明细区 -->
    <el-card
      ref="detailCardRef"
      v-show="animating || renderMode !== 'graph'"
      class="detail-card"
      :style="detailCardStyle"
      shadow="never"
    >
      <PolicyDetailTable
        :policies="policies"
        :tabs="ACCESS_TYPES"
        :active-tab="activeTab"
        :selected-edges="selectedEdges"
        :keyword="filters.keyword"
        :center-system="filters.system"
        :loading="loading"
        :show-search="showTableSearch"
        @update:active-tab="handleTabChange"
      />
    </el-card>

    <!-- 操作指南抽屉：页面内嵌操作说明 -->
    <ItsmGuideDrawer v-model="guideVisible" />

    <!-- 页头图标按钮的悬停提示：与拓扑图应用卡片提示同款 -->
    <Teleport to="body">
      <div
        v-if="headerTip.visible"
        class="itsm-hover-tip"
        :style="{ left: `${headerTip.x}px`, top: `${headerTip.y}px` }"
      >{{ headerTip.text }}</div>
    </Teleport>
  </div>
</template>

<style scoped>
.itsm-topology-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 12px;
  box-sizing: border-box;
  overflow: hidden;
  position: relative;
  background: transparent;
  user-select: none;
  /* 阿里云账单主题：蓝紫主色（Element Plus 组件同步生效） */
  --el-color-primary: #5b7fff;
  --el-color-primary-light-3: #8aa4ff;
  --el-color-primary-light-5: #b0c2ff;
  --el-color-primary-light-7: #d3ddff;
  --el-color-primary-light-8: #e4eaff;
  --el-color-primary-light-9: #f2f5ff;
  --el-color-primary-dark-2: #4a6ee0;
  /* 分隔条拖拽光标：主题蓝的上下双向箭头（白描边提升深色背景上的辨识度） */
  --split-drag-cursor: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><path d='M12 2 L16 7 H13.2 V17 H16 L12 22 L8 17 H10.8 V7 H8 Z' fill='%235b7fff' stroke='%23ffffff' stroke-width='1.2' stroke-linejoin='round'/></svg>") 12 12, ns-resize;
}

/* ==================== 顶部区域：浮层悬挂在拓扑图上方，展开不挤压内容 ==================== */
.page-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  display: grid;
  /* 第一行固定为可悬停把手，第二行高度在 0 ↔ 内容高之间过渡 */
  grid-template-rows: 10px 0fr;
  transition: grid-template-rows 0.26s ease;
  /* 收起时只让把手接收鼠标事件，其余区域点击穿透到下方拓扑图 */
  pointer-events: none;
}

.page-top.is-open {
  grid-template-rows: 10px 1fr;
  pointer-events: auto;
  background: #f7f9ff;
  border-radius: 0 0 12px 12px;
  filter: drop-shadow(0 14px 28px rgba(15, 23, 42, 0.16));
}

.page-handle {
  pointer-events: auto;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  height: 10px;
  cursor: pointer;
}

.page-handle-grip {
  width: 64px;
  height: 6px;
  margin-top: 2px;
  border-radius: 3px;
  background: rgba(100, 116, 139, 0.45);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.18);
  transition: background 0.2s ease, width 0.2s ease;
}

.page-top:hover .page-handle-grip,
.page-top.is-open .page-handle-grip {
  width: 104px;
  background: #5b7fff;
}

.page-top-inner {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}

/* ==================== 高度拖拽分隔条 ==================== */
/* 高度 12px + 上下各 -12px 外边距：完全占据并重叠卡片间原有的 12px 间距，不改变布局高度 */
.split-handle {
  flex: 0 0 12px;
  height: 12px;
  margin: -12px 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: var(--split-drag-cursor);
  user-select: none;
  z-index: 3;
  transition: opacity 0.18s ease;
}

.split-handle.is-hidden {
  opacity: 0;
  pointer-events: none;
}

.split-grip {
  width: 64px;
  height: 4px;
  border-radius: 2px;
  background: #dbe1ec;
  transition: background 0.18s ease, width 0.18s ease;
}

.split-handle:hover .split-grip,
.split-handle.is-active .split-grip {
  width: 104px;
  background: #5b7fff;
}

/* ==================== 顶部加载光条（贴合页面头部卡片圆角） ==================== */
.page-progress {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  z-index: 2;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.22s ease;
}

.page-progress.is-active {
  opacity: 1;
}

.page-progress-bar {
  height: 100%;
  width: 0;
  /* 起点由卡片左上圆角裁切，末端保留圆角收尾 */
  border-radius: 0 999px 999px 0;
  background: linear-gradient(90deg, #5b7fff 0%, #764ba2 100%);
  box-shadow:
    0 0 8px rgba(91, 127, 255, 0.65),
    0 0 3px rgba(118, 75, 162, 0.75);
  transition: width 0.2s ease-out;
}

/* ==================== 页面头部 ==================== */
.page-header {
  position: relative;
  /* 裁切顶部光条，使其两端贴合卡片圆角 */
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  flex-shrink: 0;
  background: #fff;
  border-radius: 12px;
  padding: 16px 20px;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
}

.page-header-left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.page-header-icon {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.3);
}

.page-header-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.page-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.page-title {
  font-size: 17px;
  font-weight: 700;
  color: #303133;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.page-badge {
  font-size: 11px;
  line-height: 18px;
  padding: 0 8px;
  border-radius: 999px;
  background: #f5f3ff;
  color: #764ba2;
  border: 1px solid #ddd6fe;
  font-weight: 500;
}

.page-subtitle {
  font-size: 12px;
  color: #909399;
  line-height: 1.4;
}

/* ==================== 头部操作区：三段分组（视图 / 次要 / 主操作） ==================== */
.page-header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* 组间竖线：2px，颜色与筛选栏分隔线保持一致；
   不用过淡的灰，否则抗锯齿的半透明像素不可见，位置在小数像素上的线会显得更细 */
.header-divider {
  width: 2px;
  height: 20px;
  flex-shrink: 0;
  border-radius: 1px;
  background: #dde2ec;
}

/* 次要操作：轻量填充底 + 内描边，比纯文字清楚，又不与导出抢层级 */
.ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: 8px;
  background: #f3f7ff;
  box-shadow: inset 0 0 0 1px #e1e8f8;
  font-size: 13px;
  font-weight: 500;
  color: #4a6ee0;
  cursor: pointer;
  transition: color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
}

.ghost-btn:hover {
  color: #3f63d8;
  background: #e9f0ff;
  box-shadow: inset 0 0 0 1px #cfdcfb;
}

/* 重置视图：中性灰（信息级按钮，但文字用常规深灰，避免像禁用态） */
.ghost-btn--muted {
  background: #f7f8fa;
  box-shadow: inset 0 0 0 1px #e4e7ed;
  color: #606266;
}

.ghost-btn--muted:hover {
  background: #eef1f6;
  box-shadow: inset 0 0 0 1px #d4d9e3;
  color: #303133;
}

.ghost-btn svg {
  flex-shrink: 0;
}

/* 图标型按钮：32×32 方形，图标自带渐变色徽标，无需再铺底色 */
.ghost-btn--icon {
  width: 32px;
  padding: 0;
  justify-content: center;
  background: transparent;
  box-shadow: none;
}

.ghost-btn--icon:hover {
  background: #f2f6ff;
  box-shadow: inset 0 0 0 1px #dbe3f7;
}

/* Element Plus 会给相邻按钮加 margin-left，与 flex gap 叠加会显松散 */
.page-header-right :deep(.el-button + .el-button) {
  margin-left: 0;
}

/* 视图类型图标样式由 ItsmViewIcon 组件内部维护 */

.view-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  /* 与其他头部控件统一 32px 高度 */
  height: 32px;
  box-sizing: border-box;
  padding: 3px;
  border-radius: 8px;
  background: #e9edf3;
  border: 1px solid #d9dee7;
  box-shadow: inset 0 1px 3px rgba(15, 23, 42, 0.1);
}

.view-thumb {
  position: absolute;
  left: 0;
  /* 与 24px 按钮完全重叠 */
  top: 4px;
  height: 24px;
  border-radius: 6px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.35),
    inset 0 -1px 0 rgba(15, 23, 42, 0.12),
    0 2px 6px rgba(91, 127, 255, 0.42),
    0 1px 2px rgba(15, 23, 42, 0.2);
  opacity: 0;
  pointer-events: none;
  will-change: transform, width;
  transition:
    transform 0.28s cubic-bezier(0.4, 0, 0.2, 1),
    width 0.28s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.15s ease;
}

.view-thumb.is-ready {
  opacity: 1;
}

.view-switch-btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  border: none;
  background: transparent;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 500;
  color: #606266;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.2s ease, box-shadow 0.2s ease;
  box-shadow:
    inset 0 1px 2px rgba(15, 23, 42, 0.08),
    inset 0 -1px 0 rgba(255, 255, 255, 0.6);
}

.view-switch-btn:hover:not(:disabled) {
  color: #303133;
}

.view-switch-btn.active {
  color: #ffffff;
  font-weight: 600;
  box-shadow: none;
}

.view-switch-btn.active:hover {
  color: #ffffff;
}

.view-switch-btn:disabled {
  cursor: default;
}

/* ==================== 面板推拉动画由内联高度过渡驱动 ==================== */

.export-group {
  display: inline-flex;
  align-items: stretch;
  height: 32px;
  flex-shrink: 0;
  border-radius: 8px;
  overflow: hidden;
  /* 整组共用一条渐变，两段按钮透明叠在上面，视觉上是一个分段按钮 */
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.28);
  transition: box-shadow 0.2s ease;
}

.export-group:hover {
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.42);
}

.export-group :deep(.el-button.export-seg) {
  height: 32px;
  margin: 0 !important;
  padding: 0 7px;
  border: none !important;
  border-radius: 0 !important;
  background: transparent !important;
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  box-shadow: none !important;
}

/* Element Plus 会在按钮内部再包一层 span，且类名不是固定的，
   直接在图标上写右外边距最稳：不依赖任何内部结构 */
.export-group :deep(.el-button.export-seg svg) {
  flex-shrink: 0;
  margin-right: 3px;
}

.export-group :deep(.el-button.export-seg + .export-seg) {
  border-left: 1px solid rgba(255, 255, 255, 0.28) !important;
}

.export-group :deep(.el-button.export-seg:hover) {
  color: #fff;
  background: rgba(255, 255, 255, 0.16) !important;
}

.export-group :deep(.el-button.export-seg.is-disabled) {
  color: rgba(255, 255, 255, 0.92);
  background: transparent !important;
}

/* ==================== 拓扑卡片 ==================== */
.graph-card {
  flex-shrink: 0;
  border-radius: 12px;
  border: 1px solid #e4e7ed;
  /* 禁用 el-card 自带的 transition，避免动画结束清理内联高度时再播放一次高度动画 */
  transition: none;
}

.graph-card :deep(.el-card__header) {
  padding: 12px 18px;
  border-bottom: 1px solid #f0f2f5;
  background: #fff;
}

.graph-card :deep(.el-card__body) {
  padding: 0;
  /* Element Plus 卡片主体默认 overflow: auto，压缩动画时内容溢出会弹出原生滚动条；
     这里直接裁剪，滚动交给拓扑内部的 el-scrollbar，避免动画卡顿 */
  overflow: hidden;
}

/* 仅拓扑视图：拓扑卡片占满明细区释放出的高度 */
.graph-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  /* 高度压缩时内部内容直接裁剪，不产生原生滚动条 */
  overflow: hidden;
}

/* 全部视图：拓扑与明细平分剩余高度，内网小屏（如 1366×768）下明细表也保留足够行数 */
.itsm-topology-page:not(.is-table-hidden) .graph-card {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.itsm-topology-page:not(.is-table-hidden) .graph-card :deep(.el-card__body) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.itsm-topology-page:not(.is-table-hidden) .graph-body {
  flex: 1;
  min-height: 0;
}

.itsm-topology-page.is-table-hidden .graph-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.itsm-topology-page.is-table-hidden .graph-card :deep(.el-card__body) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.itsm-topology-page.is-table-hidden .graph-body {
  flex: 1;
  min-height: 0;
}

.graph-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.graph-title {
  display: flex;
  /* 图标徽标与标题、提示文字整体垂直居中 */
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}

/* 拓扑图标题：图标 + 标题文字整体垂直居中 */
.graph-title-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.graph-title-text {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  /* 与明细表 Tab 标题的行高保持一致 */
  line-height: 18px;
}

.graph-hint {
  font-size: 12px;
  color: #909399;
}

.stats-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.stat-pill {
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  line-height: 22px;
  padding: 0 10px;
  border-radius: 6px;
  background: #f5f7fa;
  color: #606266;
  white-space: nowrap;
  /* 与 danger 状态边框等宽，切换告警态不改变胶囊尺寸 */
  border: 1px solid transparent;
}

/* 阿里云账单风格的彩色图标点：蓝 / 紫 / 青 / 橙 */
.stats-pills .stat-pill::before {
  content: '';
  width: 6px;
  height: 6px;
  margin-right: 6px;
  border-radius: 2px;
  flex-shrink: 0;
  background: linear-gradient(135deg, #5b7fff, #3d5af1);
}

.stats-pills .stat-pill:nth-child(2)::before {
  background: linear-gradient(135deg, #9254de, #6f42c1);
}

.stats-pills .stat-pill:nth-child(3)::before {
  background: linear-gradient(135deg, #36cfc9, #13a8a8);
}

.stats-pills .stat-pill:nth-child(4)::before {
  background: linear-gradient(135deg, #ffa940, #fa8c16);
}

.stat-pill strong {
  color: #303133;
  /* 固定数字区域宽度：条数位数变化时不撑开胶囊，避免整行跳动 */
  display: inline-block;
  min-width: 2.4em;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.stat-unit {
  margin-left: 2px;
}

.stat-pill.danger {
  background: #fef0f0;
  color: #f56c6c;
  border-color: #fde2e2;
}

.stat-pill.danger strong {
  color: #f56c6c;
}

.stat-pill.danger::before {
  background: linear-gradient(135deg, #f78989, #f56c6c);
}

/* ==================== 明细卡片 ==================== */
.detail-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid #e4e7ed;
  /* 同上：高度由视图切换动画控制，不需卡片自身过渡 */
  transition: none;
}

.detail-card :deep(.el-card__body) {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 0 16px 10px;
  overflow: hidden;
}

/* 页头图标按钮的悬停提示：与拓扑图应用卡片提示完全一致，居中于鼠针下方 */
.itsm-hover-tip {
  position: fixed;
  z-index: 3000;
  max-width: 360px;
  padding: 6px 10px;
  border-radius: 8px;
  /* 水平居中于鼠标位置（x 为鼠针 x，配合 -50% 平移） */
  transform: translateX(-50%);
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgba(91, 127, 255, 0.35);
  pointer-events: none;
}
</style>

