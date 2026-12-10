<script setup>
/**
 * @author： 魏阳阳
 * @desc：ITSM 网络访问关系拓扑 - 左-中-右三列 DAG 可视化（精致卡片风格）
 * @date： 2026-11-23
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ItsmEmptyState from './ItsmEmptyState.vue'

const props = defineProps({
  graph: { type: Object, default: () => ({}) },
  selectedEdges: { type: Array, default: () => [] },
  envLabel: { type: String, default: '' },
  envCode: { type: String, default: '' },
  // 折叠公共基础系统：前后端双重保障，避免公共基础卡片隐藏后仍残留连线/箭头
  hideCommon: { type: Boolean, default: false },
  // 当前筛选结果为空（非加载状态）时展示空态占位
  empty: { type: Boolean, default: false },
  // 占满模式：隐藏明细表时，拓扑画布撑满剩余高度
  fill: { type: Boolean, default: false },
  // 分隔条拖拽中：暂停缩放后的自动居中，避免画布持续平滑滚动
  suspendCenter: { type: Boolean, default: false },
})
const emit = defineEmits(['select-edge', 'drill-system', 'clear-focus', 'remove-routes'])

// 画布几何参数
const NODE_W = 216
const NODE_H = 62
const GAP_Y = 24
const STEP_Y = NODE_H + GAP_Y
const LEFT_X = 75
const CENTER_X = 492
const RIGHT_X = 909

// 按字符宽度估算文本宽度（中文按字号、西文按 0.56 倍字号），用于连线标签胶囊
function textWidth(text, fontSize = 10) {
  let width = 0
  for (const char of String(text)) {
    width += char.charCodeAt(0) > 255 ? fontSize : fontSize * 0.56
  }
  return width
}

function pillWidth(text, minWidth, fontSize = 10) {
  return Math.max(minWidth, textWidth(text, fontSize) + 14)
}

// 列标题标签：三列顶部标题胶囊，宽度按文字自适应
const COLUMN_TITLES = [
  { cx: LEFT_X + NODE_W / 2, text: '入向调用方 · 谁访问我', center: false },
  { cx: CENTER_X + NODE_W / 2, text: '当前中心业务系统', center: true },
  { cx: RIGHT_X + NODE_W / 2, text: '出向被调用方 · 我访问谁', center: false },
].map((item) => ({ ...item, width: textWidth(item.text, 11) + 28 }))

// 卡片右上角策略条数角标：点击选中该系统的访问路线（阻止冒泡，避免触发系统下钻）
const BADGE_H = 18

function badgeBox(node) {
  const text = `${node.count ?? 0} 条`
  const width = Math.max(32, textWidth(text, 10) + 16)
  return {
    x: node.x + NODE_W - 12 - width,
    y: node.y + 8,
    width,
    height: BADGE_H,
    text,
  }
}

// 卡片标题截断：右侧要给右上角条数角标留位置，超出可用宽度时截断并补省略号
// （中文按 1 个字宽、西文按 0.56 个字宽估算，与 textWidth 口径一致）
function fitNodeTitle(text, maxWidth = 104, fontSize = 11.5) {
  const value = String(text ?? '')
  let width = 0
  let result = ''
  for (const char of value) {
    const charWidth = char.charCodeAt(0) > 255 ? fontSize : fontSize * 0.56
    if (width + charWidth > maxWidth) return `${result}…`
    width += charWidth
    result += char
  }
  return result
}

function onBadgeClick(event, node) {
  event.stopPropagation()
  if (node.kind === 'terminal') emit('select-edge', terminalPayload(node))
  else if (node.side === 'out') emit('select-edge', appPayload(centerSystem.value, node.system))
  else emit('select-edge', appPayload(node.system, centerSystem.value))
}

// 卡片 / 按钮悬停提示：自定义主题提示框（原生 <title> 无法控制样式）
// centered = true 时水平居中在鼠标正下方（用于工具条按钮）；否则跟随在鼠标右下
const hoverTip = ref({ visible: false, left: 0, top: 0, text: '', centered: false })

function hoverTipPosition(event, centered) {
  return {
    left: centered ? event.clientX : event.clientX + 14,
    top: event.clientY + 16,
  }
}

function showHoverTip(event, text, options = {}) {
  if (!text) return
  const centered = Boolean(options.centered)
  hoverTip.value = { visible: true, text, centered, ...hoverTipPosition(event, centered) }
}

function moveHoverTip(event) {
  if (!hoverTip.value.visible) return
  hoverTip.value = { ...hoverTip.value, ...hoverTipPosition(event, hoverTip.value.centered) }
}

function hideHoverTip() {
  hoverBadge.value = null
  if (!hoverTip.value.visible) return
  hoverTip.value = { ...hoverTip.value, visible: false }
}

// 条数角标悬停：高亮框 + 正确提示词
const hoverBadge = ref(null)

function nodeTipText(node) {
  return node.kind === 'terminal' ? `查看${node.label}明细` : `点击切换 [${node.system}] 为中心系统`
}

function showBadgeTip(event, node) {
  hoverBadge.value = {
    x: node.badge.x,
    y: node.badge.y,
    width: node.badge.width,
    height: node.badge.height,
    text: node.badge.text,
  }
  showHoverTip(event, `共 ${node.count ?? 0} 条策略，点击选中该访问路线`)
}

function restoreNodeTip(event, node) {
  hoverBadge.value = null
  showHoverTip(event, nodeTipText(node))
}

const centerSystem = computed(() => props.graph?.center?.system || '')

// 中心系统环境标识的强调色：不同环境用高对比色，白底胶囊上清晰可辨
const ENV_ACCENTS = {
  prod: '#059669',
  prerelease: '#2563EB',
  zb: '#0891B2',
  sit: '#D97706',
  dev: '#7C3AED',
  uat: '#DB2777',
  other: '#6B7280',
  all: '#475569',
}
const envColor = computed(() => ENV_ACCENTS[props.envCode] || '#4A6EE0')

// 终端聚合节点 → 选中标识
function terminalEdgeType(node) {
  return node.accessType === '固定终端访问' ? 'fixed' : 'custom'
}

function terminalPayload(node) {
  // 带上上下游信息，便于“已选路线”展示为“终端 → 所选系统”
  return {
    type: terminalEdgeType(node),
    from: node.label || '终端',
    to: centerSystem.value,
    label: `${node.label} (聚合节点)`,
  }
}

function appPayload(from, to) {
  return { type: 'app', from, to, label: `${from} ➔ ${to}` }
}

// 路线唯一标识：应用系统间按“发起方|响应方”，终端聚合与内部互访按类型
function edgeKey(edge) {
  if (!edge) return ''
  return edge.type === 'app' ? `app|${edge.from}|${edge.to}` : edge.type
}

// 节点视觉装饰：卡片配色与图标胶囊（环境仅在中心系统展示）
function decorateNode(node) {
  if (node.kind === 'terminal') {
    const isFixed = node.accessType === '固定终端访问'
    return {
      ...node,
      isFixed,
      icon: isFixed ? 'monitor' : 'user',
      iconBg: isFixed ? '#FFF1D6' : '#EFE6FF',
      iconStroke: isFixed ? '#B45309' : '#6D28D9',
      fill: isFixed ? '#FFFCF5' : '#FBF9FF',
      border: isFixed ? '#F3D8A9' : '#DCCFF7',
      titleColor: isFixed ? '#B45309' : '#6D28D9',
      metaColor: isFixed ? '#C08A4A' : '#8B7BB8',
      chipBg: isFixed ? '#FFF1D6' : '#EFE6FF',
      chipColor: isFixed ? '#B45309' : '#6D28D9',
      dashed: true,
      badge: badgeBox(node),
    }
  }

  const isCommon = Boolean(node.isCommon)
  return {
    ...node,
    isCommon,
    // 应用系统统一使用同一套彩色图标（上下游、是否公共基础一致）
    icon: 'app',
    iconBg: 'url(#itsm-app-icon-surface)',
    iconStroke: '#FFFFFF',
    fill: node.hasCross ? '#FFF7F7' : 'url(#itsm-node-surface)',
    border: node.hasCross ? '#F2B8B8' : isCommon ? '#C4D2EC' : '#D3DDF7',
    titleColor: '#303133',
    metaColor: '#909399',
    chipBg: isCommon ? '#EEF3F8' : '#F5F7FA',
    chipColor: isCommon ? '#7C8DA3' : '#606266',
    dashed: isCommon,
    badge: badgeBox(node),
  }
}

const layout = computed(() => {
  // 折叠公共基础系统：即使后端仍返回公共基础节点，前端也不再绘制其卡片与连线/箭头
  const isHiddenCommon = (node) => props.hideCommon && node.isCommon
  const inbound = (props.graph?.inbound || []).filter((node) => !isHiddenCommon(node))
  const outbound = (props.graph?.outbound || []).filter((node) => !isHiddenCommon(node))
  const self = props.graph?.self || null
  const maxRows = Math.max(inbound.length, outbound.length, 1)
  const extraBottom = self ? 78 : 20
  const svgH = Math.max(360, maxRows * STEP_Y + 80 + extraBottom)
  const centerY = (svgH - extraBottom - NODE_H) / 2
  const centerMidY = centerY + NODE_H / 2

  // 聚焦模式：可多选路线，选中的路线及两端节点保持清晰，其余元素变暗（相机景深效果）
  const selection = Array.isArray(props.selectedEdges) ? props.selectedEdges : []
  const selectionKeys = new Set(selection.map((edge) => edgeKey(edge)).filter(Boolean))
  const hasSelection = selectionKeys.size > 0
  const isNodeFocused = (node) => {
    if (!hasSelection) return false
    if (node.kind === 'terminal') return selectionKeys.has(terminalEdgeType(node))
    // 同一系统可能同时出现在左右两列：按节点所在列匹配对应方向的路线键，
    // 否则选中出向路线时，左侧同名入向卡片也会被误点亮
    const center = centerSystem.value
    return node.side === 'out'
      ? selectionKeys.has(`app|${center}|${node.system}`)
      : selectionKeys.has(`app|${node.system}|${center}`)
  }
  const withFocus = (node) => {
    const focused = isNodeFocused(node)
    return { ...node, focused }
  }

  // 左侧节点（终端聚合节点 + 入向应用系统）
  const leftStartY = (svgH - extraBottom - (inbound.length * STEP_Y - GAP_Y)) / 2
  const leftNodes = inbound.map((item, index) => decorateNode({
    ...item,
    side: 'in',
    x: LEFT_X,
    y: Math.max(52, leftStartY) + index * STEP_Y,
  })).map(withFocus)

  // 右侧节点（出向被调用方系统）
  const rightStartY = (svgH - extraBottom - (outbound.length * STEP_Y - GAP_Y)) / 2
  const rightNodes = outbound.map((item, index) => decorateNode({
    ...item,
    side: 'out',
    x: RIGHT_X,
    y: Math.max(52, rightStartY) + index * STEP_Y,
  })).map(withFocus)

  // 入向连线：左列 → 中心节点
  const leftEdges = leftNodes.map((node) => {
    const p0 = { x: LEFT_X + NODE_W, y: node.y + NODE_H / 2 }
    const p3 = { x: CENTER_X - 8, y: centerMidY }
    const midX = (p0.x + p3.x) / 2
    const p1 = { x: midX, y: p0.y }
    const p2 = { x: midX, y: p3.y }
    const pathD = `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`
    const isTerminal = node.kind === 'terminal'
    const selected = isTerminal
      ? selectionKeys.has(terminalEdgeType(node))
      : selectionKeys.has(`app|${node.system}|${centerSystem.value}`)
    let stroke = '#9AA9BC'
    let marker = 'itsm-arrow-normal'
    let dash = ''
    if (isTerminal) {
      // 固定/自定义终端聚合统一用青色虚线，与卡片配色区分开
      stroke = '#14B8A6'
      marker = 'itsm-arrow-terminal'
      dash = '5 4'
    } else if (node.hasCross) {
      stroke = '#EF4444'
      marker = 'itsm-arrow-danger'
      dash = '5 4'
    }
    if (selected) {
      stroke = '#5B7FFF'
      marker = 'itsm-arrow-active'
    }
    return {
      key: `left-${node.kind}-${node.system || node.accessType}`,
      pathD,
      selected,
      stroke,
      marker,
      dash,
      payload: isTerminal ? terminalPayload(node) : appPayload(node.system, centerSystem.value),
    }
  })

  // 出向连线：中心节点 → 右列
  const rightEdges = rightNodes.map((node) => {
    const p0 = { x: CENTER_X + NODE_W, y: centerMidY }
    const p3 = { x: RIGHT_X - 8, y: node.y + NODE_H / 2 }
    const midX = (p0.x + p3.x) / 2
    const p1 = { x: midX, y: p0.y }
    const p2 = { x: midX, y: p3.y }
    const pathD = `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`
    const selected = selectionKeys.has(`app|${centerSystem.value}|${node.system}`)
    const stroke = selected ? '#5B7FFF' : node.hasCross ? '#EF4444' : '#9AA9BC'
    const marker = selected ? 'itsm-arrow-active' : node.hasCross ? 'itsm-arrow-danger' : 'itsm-arrow-normal'
    return {
      key: `right-${node.system}`,
      pathD,
      selected,
      stroke,
      marker,
      dash: node.hasCross && !selected ? '5 4' : '',
      payload: appPayload(centerSystem.value, node.system),
    }
  })

  // 中心系统内部互访自环
  let selfEdge = null
  if (self) {
    const cx = CENTER_X + NODE_W / 2
    const sy = centerY + NODE_H
    const selected = selectionKeys.has('self')
    const pillText = `内部互访 · ${self.count} 条`
    selfEdge = {
      pathD: `M ${cx - 34} ${sy - 2} C ${cx - 56} ${sy + 50}, ${cx + 56} ${sy + 50}, ${cx + 37} ${sy + 8}`,
      selected,
      stroke: selected ? '#5B7FFF' : '#9AA9BC',
      marker: selected ? 'itsm-arrow-active' : 'itsm-arrow-normal',
      pillText,
      pillW: pillWidth(pillText, 96),
      pillX: cx,
      pillY: sy + 28,
      pillFill: selected ? '#F2F5FF' : '#FFFFFF',
      pillStroke: selected ? '#B0C2FF' : '#E3EAF3',
      pillTextColor: selected ? '#5B7FFF' : '#475569',
      payload: {
        type: 'self',
        from: centerSystem.value,
        to: centerSystem.value,
        label: `${centerSystem.value} (内部互访)`,
      },
    }
  }

  // 聚焦遮罩：多选路线时只生成少量遮罩形状，避免逐个节点/连线改透明度导致整图重绘
  let focusMask = null
  // 选中的全部路线在遮罩之上按原始轮廓重绘，线条与箭头不会出现半透明
  let focusedEdges = []
  if (hasSelection) {
    // 镂空严格贴合卡片轮廓：只留 1px 余量覆盖描边，避免顺带照亮隔壁连线
    const nodeRects = [
      { x: CENTER_X - 1, y: centerY - 1, width: NODE_W + 2, height: NODE_H + 2, rx: 13 },
    ]
    const seenPeers = new Set()
    selection.forEach((edge) => {
      if (edge.type === 'app') {
        // 按方向定位对端卡片：from=中心 → 出向（右列）；to=中心 → 入向（左列）
        const isOutbound = edge.from === centerSystem.value
        const peerSystem = isOutbound ? edge.to : edge.from
        const peerNode = isOutbound
          ? rightNodes.find((node) => node.system === peerSystem)
          : leftNodes.find((node) => node.system === peerSystem)
        // 同一系统可能左右各有一张卡片，镂空时按“侧别+系统名”去重
        const peerKey = peerNode ? `${peerNode.side}|${peerNode.system}` : ''
        if (peerNode && !seenPeers.has(peerKey)) {
          seenPeers.add(peerKey)
          nodeRects.push({
            x: peerNode.x - 1,
            y: peerNode.y - 1,
            width: NODE_W + 2,
            height: NODE_H + 2,
            rx: 12,
          })
        }
      } else if (edge.type === 'fixed' || edge.type === 'custom') {
        const peerNode = leftNodes.find(
          (node) => node.kind === 'terminal' && terminalEdgeType(node) === edge.type
        )
        if (peerNode && !seenPeers.has(peerNode.accessType)) {
          seenPeers.add(peerNode.accessType)
          nodeRects.push({
            x: peerNode.x - 1,
            y: peerNode.y - 1,
            width: NODE_W + 2,
            height: NODE_H + 2,
            rx: 12,
          })
        }
      }
    })

    // 内部互访自环选中时：只把胶囊加入镂空（胶囊在底层、不透明，本身就能遮住穿过它的虚线），
    // 自环线条仍走遮罩之上的重绘层，并用专用遮罩扣掉胶囊区域，线条不会从胶囊上穿过
    if (selfEdge && selfEdge.selected) {
      focusMask = {
        nodeRects,
        pill: {
          x: selfEdge.pillX - selfEdge.pillW / 2 - 1,
          y: selfEdge.pillY - 1,
          width: selfEdge.pillW + 2,
          height: 22,
          rx: 11,
        },
      }
    } else {
      focusMask = { nodeRects }
    }
    focusedEdges = [
      ...leftEdges.filter((edge) => edge.selected),
      ...rightEdges.filter((edge) => edge.selected),
      ...(selfEdge && selfEdge.selected ? [selfEdge] : []),
    ].map((edge) => ({ key: edge.key || 'self', pathD: edge.pathD, marker: edge.marker }))
  }

  return {
    svgH,
    centerY,
    leftNodes,
    rightNodes,
    leftEdges,
    rightEdges,
    selfEdge,
    focusMask,
    focusedEdges,
    hasSelection,
    hasInbound: leftNodes.length > 0,
    hasOutbound: rightNodes.length > 0,
  }
})

const centerMeta = computed(() => props.graph?.center || {})

// ===== 聚焦过渡：进入时立即生效，退出时保留镂空与重绘线一小段时间，配合遮罩淡出 =====
// 淡出时长需略长于 CSS 里的 opacity 过渡（0.26s）
const FOCUS_FADE_MS = 280
const fadeMask = ref(null)
const fadeEdges = ref([])
let focusFadeTimer = null

watch(
  () => layout.value,
  (next) => {
    if (next.hasSelection) {
      clearTimeout(focusFadeTimer)
      fadeMask.value = next.focusMask
      fadeEdges.value = next.focusedEdges
      return
    }
    if (!fadeMask.value && !fadeEdges.value.length) return
    // 取消选中：遮罩与重绘线先淡出，再清掉旧镂空，避免瞬间全图变暗或线条闪回
    clearTimeout(focusFadeTimer)
    focusFadeTimer = setTimeout(() => {
      fadeMask.value = null
      fadeEdges.value = []
    }, FOCUS_FADE_MS)
  },
  { immediate: true }
)

// 已选路线列表：把选中的上游与下游组合成完整链路（上 → 中 → 下），
// 多选时按笛卡尔积拆分：2 个上游 + 1 个下游 → 两条链路，反之同理
const selectedRoutes = computed(() => {
  const center = centerSystem.value
  const edges = Array.isArray(props.selectedEdges) ? props.selectedEdges : []
  const upstreams = []
  const downstreams = []
  const selfs = []

  edges.forEach((edge) => {
    const from = edge.from || ''
    const to = edge.to || ''
    if (edge.type === 'self') {
      selfs.push(edge)
      return
    }
    if (from && to && to === center && from !== center) {
      upstreams.push({ key: edgeKey(edge), name: from })
    } else if (from && to && from === center && to !== center) {
      downstreams.push({ key: edgeKey(edge), name: to })
    } else if (from && !to) {
      upstreams.push({ key: edgeKey(edge), name: from })
    }
  })

  const routes = []
  if (upstreams.length && downstreams.length) {
    upstreams.forEach((up) => {
      downstreams.forEach((down) => {
        routes.push({
          key: `${up.key}|${down.key}`,
          upstream: up.name,
          centerLabel: center,
          downstream: down.name,
          edgeKeys: [up.key, down.key],
        })
      })
    })
  } else if (upstreams.length) {
    upstreams.forEach((up) => {
      routes.push({ key: up.key, upstream: up.name, centerLabel: center, downstream: '', edgeKeys: [up.key] })
    })
  } else if (downstreams.length) {
    downstreams.forEach((down) => {
      routes.push({ key: down.key, upstream: '', centerLabel: center, downstream: down.name, edgeKeys: [down.key] })
    })
  }

  selfs.forEach((edge) => {
    routes.push({
      key: edgeKey(edge),
      upstream: '',
      centerLabel: center,
      downstream: '',
      // 内部互访是自环：面板中按「中心系统 ⟲ 中心系统 + 内部互访徽标」展示
      selfLoop: true,
      edgeKeys: [edgeKey(edge)],
    })
  })

  return routes
})

// ===== 已选路线面板：尺寸变化时做撑开 / 收起的过渡动画 =====
// 面板绝对定位、宽高随内容自适应，无法直接 transition auto；
// 用 FLIP 把上一帧尺寸作为起点，再过渡到新尺寸，避免选中/取消路线时面板突变
const selectedBarRef = ref(null)
let barObserver = null
let barPrev = null
let barAnimating = false
let barTimer = null

function animateSelectedBarSize() {
  const el = selectedBarRef.value
  if (!el || barAnimating) return
  const nextW = el.offsetWidth
  const nextH = el.offsetHeight
  if (!nextW || !nextH) return
  if (!barPrev) {
    barPrev = { w: nextW, h: nextH }
    return
  }
  const from = barPrev
  barPrev = { w: nextW, h: nextH }
  if (Math.abs(nextW - from.w) <= 1 && Math.abs(nextH - from.h) <= 1) return

  barAnimating = true
  // 先量出新布局下列表的实际宽度：动画期间内容就按“最终宽度”排版，
  // 面板只负责撑开/收拢窗口，文本不会逐帧重排导致省略号位置跳变
  const routesEl = el.querySelector('.selected-routes')
  const routesW = routesEl ? Math.ceil(routesEl.getBoundingClientRect().width) : 0
  el.classList.add('is-resizing')
  if (routesW > 0) el.style.setProperty('--bar-routes-w', `${routesW}px`)
  el.style.width = `${from.w}px`
  el.style.height = `${from.h}px`
  // 强制同步一次布局，让起始尺寸先生效，再开始过渡
  void el.offsetWidth
  el.style.transition = 'width 0.26s ease, height 0.26s ease'
  requestAnimationFrame(() => {
    el.style.width = `${nextW}px`
    el.style.height = `${nextH}px`
  })
  clearTimeout(barTimer)
  barTimer = setTimeout(() => {
    el.style.transition = ''
    el.style.width = ''
    el.style.height = ''
    el.style.removeProperty('--bar-routes-w')
    el.classList.remove('is-resizing')
    barAnimating = false
    // 动画期间内容再次变化时，用最终尺寸补一次校正
    requestAnimationFrame(animateSelectedBarSize)
  }, 300)
}

// 面板随 empty 状态挂载/卸载：模板 ref 变化时重新绑定观察器
watch(selectedBarRef, (el) => {
  if (barObserver) {
    barObserver.disconnect()
    barObserver = null
  }
  barPrev = null
  if (!el || typeof ResizeObserver === 'undefined') return
  barObserver = new ResizeObserver(() => animateSelectedBarSize())
  barObserver.observe(el)
})

// ===== 整体缩放 =====
// 手动缩放范围：50 ~ 120；默认 / 重置后为 80%
const ZOOM_MIN = 50
const ZOOM_MAX = 120
const DEFAULT_ZOOM_PERCENT = 80

const zoom = ref(DEFAULT_ZOOM_PERCENT / 100)
const zoomPercent = computed({
  get: () => Math.round(zoom.value * 100),
  set: (value) => {
    const next = Number(value)
    const safe = Number.isFinite(next) ? next : DEFAULT_ZOOM_PERCENT
    zoom.value = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, safe)) / 100
  },
})

// 恢复默认比例（80%）
function resetZoom() {
  zoomPercent.value = DEFAULT_ZOOM_PERCENT
}

// 供页面（分隔条拖拽 / 重置视图）控制缩放
function setZoomPercent(value) {
  zoomPercent.value = Number(value)
}

// 缩放步进：每次 ±10%，边界由 zoomPercent 的 setter 兜底（50~120）
function stepZoom(delta) {
  zoomPercent.value += delta
}

// 比例值可直接录入：编辑期间只维护草稿，失焦 / 回车时才校验并应用（50~120）
const zoomDraft = ref(String(zoomPercent.value))

watch(zoomPercent, (value) => {
  zoomDraft.value = String(value)
})

function handleZoomInput(event) {
  // 只接受数字，避免粘贴进非法字符
  const digits = event.target.value.replace(/\D/g, '').slice(0, 3)
  event.target.value = digits
  zoomDraft.value = digits
}

function commitZoomDraft() {
  const parsed = Number(zoomDraft.value)
  if (zoomDraft.value !== '' && Number.isFinite(parsed)) {
    // 超出 50~120 时自动收敛到边界，由 setter 统一处理
    zoomPercent.value = parsed
  }
  zoomDraft.value = String(zoomPercent.value)
}

function resetZoomDraft() {
  zoomDraft.value = String(zoomPercent.value)
}

function handleZoomEnter(event) {
  event.target.blur()
}

// 画布始终铺满视口宽度（背景不出现空白），只缩放内部 SVG；
// 放大时画布同步加宽以便横向滚动
const canvasStyle = computed(() => ({
  width: `${Math.max(1, zoom.value) * 100}%`,
  // 已选路线卡片绝对定位悬浮，不占用文档流（这里只保留列标题的基础留白）
  paddingTop: '34px',
}))

const svgStyle = computed(() => ({
  width: `${(zoom.value / Math.max(1, zoom.value)) * 100}%`,
  minWidth: `${960 * zoom.value}px`,
}))

// ===== 数据切换后自动将中心系统卡片定位到可视区正中心 =====
const graphScrollbarRef = ref(null)
const centerNodeRef = ref(null)
let centerRaf = 0

function centerOnCenterNode() {
  const scrollbar = graphScrollbarRef.value
  const wrap = scrollbar?.wrapRef || scrollbar?.$el?.querySelector('.el-scrollbar__wrap')
  const node = centerNodeRef.value
  if (!wrap || !node) return
  const nodeRect = node.getBoundingClientRect()
  const wrapRect = wrap.getBoundingClientRect()
  if (!nodeRect.width || !wrapRect.width) return
  // 当前滚动位置 + 节点中心与视口中心的偏差 = 目标滚动位置
  const left = wrap.scrollLeft + (nodeRect.left + nodeRect.width / 2) - (wrapRect.left + wrapRect.width / 2)
  const top = wrap.scrollTop + (nodeRect.top + nodeRect.height / 2) - (wrapRect.top + wrapRect.height / 2)
  const targetLeft = Math.max(0, left)
  const targetTop = Math.max(0, top)
  // 已经在中心附近就不再滚：避免滚动引起滚动条出现/消失后反复触发
  if (Math.abs(targetLeft - wrap.scrollLeft) < 1 && Math.abs(targetTop - wrap.scrollTop) < 1) return
  wrap.scrollTo({ left: targetLeft, top: targetTop, behavior: 'smooth' })
}

// 等两帧再定位：缩放、卡片高度变化后布局才稳定
function scheduleCenterOnCenterNode() {
  if (centerRaf) cancelAnimationFrame(centerRaf)
  nextTick(() => {
    centerRaf = requestAnimationFrame(() => {
      centerRaf = requestAnimationFrame(() => {
        centerRaf = 0
        centerOnCenterNode()
      })
    })
  })
}

// 切换系统 / 环境 / 访问方向 / 折叠：数据或空态变化后重新居中
watch(
  () => [props.graph, props.empty],
  () => scheduleCenterOnCenterNode()
)

// 缩放比例变化：画布宽度有 200ms 过渡，先滚一次、过渡结束再校准一次，
// 保证放大 / 缩小后中心系统仍停在可视区正中心
let zoomCenterTimer = null
watch(zoom, () => {
  // 分隔条拖拽期间由页面连续设置缩放，不重复触发居中滚动
  if (props.suspendCenter) {
    clearTimeout(zoomCenterTimer)
    return
  }
  scheduleCenterOnCenterNode()
  clearTimeout(zoomCenterTimer)
  zoomCenterTimer = setTimeout(() => scheduleCenterOnCenterNode(), 240)
})

// 视图类型切换（双栏 / 仅拓扑 / 仅明细）会改变拓扑容器尺寸，
// 通过监听根节点尺寸变化来重新居中（防抖到动画结束后再算）
const rootRef = ref(null)
let rootObserver = null
let rootResizeTimer = null

onMounted(() => {
  scheduleCenterOnCenterNode()
  if (typeof ResizeObserver !== 'undefined' && rootRef.value) {
    rootObserver = new ResizeObserver(() => {
      clearTimeout(rootResizeTimer)
      // 视图切换动画约 320ms，等尺寸稳定再定位，避免与动画相互拉扯
      rootResizeTimer = setTimeout(() => scheduleCenterOnCenterNode(), 180)
    })
    rootObserver.observe(rootRef.value)
  }
})

onBeforeUnmount(() => {
  if (centerRaf) cancelAnimationFrame(centerRaf)
  clearTimeout(rootResizeTimer)
  clearTimeout(zoomCenterTimer)
  clearTimeout(focusFadeTimer)
  clearTimeout(barTimer)
  if (barObserver) barObserver.disconnect()
  if (rootObserver) rootObserver.disconnect()
})

// 暴露给页面：分隔条拖拽调节缩放、重置视图、拖拽结束后手动居中
defineExpose({ setZoomPercent, resetZoom, centerOnCenterNode })
</script>

<template>
  <div ref="rootRef" class="topology-graph" :class="{ 'is-fill': fill, 'is-split-dragging': suspendCenter }">
    <!-- 已选路线：顶部居中，未选择时展示空态（悬停不显示提示） -->
    <div v-if="!empty" ref="selectedBarRef" class="graph-selected-bar">
      <div class="selected-head">
        <span class="selected-title">已选路线</span>
        <!-- 路线条数统计：未选择显示 0 条，选择后显示实际链路条数 -->
        <span class="route-count" :class="{ 'is-empty': !selectedRoutes.length }">{{ selectedRoutes.length }} 条</span>
        <button
          type="button"
          class="selected-clear-btn"
          :disabled="!selectedRoutes.length"
          @click="emit('clear-focus')"
        >清除全部</button>
      </div>
      <el-scrollbar v-if="selectedRoutes.length" class="selected-routes" max-height="110px">
        <div class="selected-routes-inner">
          <div v-for="route in selectedRoutes" :key="route.key" class="route-line">
          <!-- 内部互访：自环双端展示（中心系统 ⟲ 中心系统 + 内部互访徽标） -->
          <template v-if="route.selfLoop">
            <span class="route-node route-node--self" :title="route.centerLabel">{{ route.centerLabel }}</span>
            <span class="route-loop" aria-hidden="true">⟲</span>
            <span class="route-node route-node--self" :title="route.centerLabel">{{ route.centerLabel }}</span>
            <span class="route-self-badge">内部互访</span>
          </template>
          <template v-else>
            <template v-if="route.upstream">
              <span class="route-node">{{ route.upstream }}</span>
              <span class="route-arrow">→</span>
            </template>
            <span class="route-node is-center">{{ route.centerLabel }}</span>
            <template v-if="route.downstream">
              <span class="route-arrow">→</span>
              <span class="route-node">{{ route.downstream }}</span>
            </template>
          </template>
          </div>
        </div>
      </el-scrollbar>
    </div>
    <!-- 缩放控制：右侧竖排控件（＋ / 比例 / －），下方为恢复默认比例与定位 -->
    <div v-if="!empty" class="graph-zoom-bar">
      <button
        type="button"
        class="zoom-step-btn"
        aria-label="放大 10%"
        :disabled="zoomPercent >= ZOOM_MAX"
        @click="stepZoom(10)"
      >
        <svg viewBox="0 0 12 12" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M6 2.2v7.6M2.2 6h7.6" />
        </svg>
      </button>
      <input
        class="zoom-value-input"
        type="text"
        inputmode="numeric"
        maxlength="3"
        aria-label="缩放比例（50~120）"
        :value="zoomDraft"
        @input="handleZoomInput"
        @focus="$event.target.select()"
        @blur="commitZoomDraft"
        @keydown.enter="handleZoomEnter"
        @keydown.esc="resetZoomDraft"
      />
      <button
        type="button"
        class="zoom-step-btn"
        aria-label="缩小 10%"
        :disabled="zoomPercent <= ZOOM_MIN"
        @click="stepZoom(-10)"
      >
        <svg viewBox="0 0 12 12" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <path d="M2.2 6h7.6" />
        </svg>
      </button>
      <span class="zoom-divider" aria-hidden="true"></span>
      <button
        type="button"
        class="zoom-reset-btn"
        aria-label="恢复默认比例（80%）"
        @click="resetZoom"
        @mouseenter="showHoverTip($event, '恢复默认比例（80%）', { centered: true })"
        @mousemove="moveHoverTip"
        @mouseleave="hideHoverTip"
      >
        <!-- 与页头「重置视图」同源的环形箭头图标，语义一致 -->
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      </button>
      <button
        type="button"
        class="zoom-center-btn"
        aria-label="定位"
        @click="centerOnCenterNode"
        @mouseenter="showHoverTip($event, '定位', { centered: true })"
        @mousemove="moveHoverTip"
        @mouseleave="hideHoverTip"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <circle cx="8" cy="8" r="4.6" />
          <path d="M8 1.4v2.2M8 12.4v2.2M1.4 8h2.2M12.4 8h2.2" />
          <circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      </button>
    </div>
    <!-- 数据为空：展示统一空态图标 -->
    <div v-if="empty" class="graph-empty">
      <ItsmEmptyState
        icon="topology"
        title="暂无网络访问关系"
        description="当前系统在所选环境与访问方向下没有可展示的访问策略"
      />
    </div>
    <el-scrollbar
      v-else
      ref="graphScrollbarRef"
      class="graph-scrollbar"
      max-height="100%"
    >
    <div class="graph-canvas" :style="canvasStyle">
      <svg
        :viewBox="`0 0 1200 ${layout.svgH}`"
        preserveAspectRatio="xMidYMid meet"
        class="topology-svg"
        :style="svgStyle"
        role="img"
        aria-label="应用系统网络访问关系拓扑图"
      >
        <defs>
          <linearGradient id="itsm-node-surface" x1="0" y1="0" x2="1" y2="1">
            <stop stop-color="#EEF4FF" />
            <stop offset="1" stop-color="#F5F0FF" />
          </linearGradient>
          <linearGradient id="itsm-center-surface" x1="0" y1="0" x2="1" y2="1">
            <stop stop-color="#5B7FFF" />
            <stop offset="1" stop-color="#764BA2" />
          </linearGradient>

          <linearGradient id="itsm-app-icon-surface" x1="0" y1="0" x2="1" y2="1">
            <stop stop-color="#5B7FFF" />
            <stop offset="1" stop-color="#764BA2" />
          </linearGradient>

          <marker id="itsm-arrow-normal" viewBox="0 0 10 10" refX="4.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="18" markerHeight="18" orient="auto">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#9AA9BC" />
          </marker>
          <marker id="itsm-arrow-active" viewBox="0 0 10 10" refX="4.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="18" markerHeight="18" orient="auto">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#5B7FFF" />
          </marker>
          <marker id="itsm-arrow-danger" viewBox="0 0 10 10" refX="4.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="18" markerHeight="18" orient="auto">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#EF4444" />
          </marker>
          <marker id="itsm-arrow-terminal" viewBox="0 0 10 10" refX="4.5" refY="5" markerUnits="userSpaceOnUse" markerWidth="18" markerHeight="18" orient="auto">
            <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#14B8A6" />
          </marker>

          <!-- 聚焦遮罩：白色区域绘制遮罩，黑色区域镂空露出当前路线及两端节点。
               镂空区域取 fadeMask：取消选中后保留到遮罩淡出结束，避免淡出过程中整图变暗 -->
          <mask id="itsm-focus-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1200" :height="layout.svgH">
            <rect x="0" y="0" width="1200" :height="layout.svgH" fill="#FFFFFF" />
            <template v-if="fadeMask">
              <rect x="0" y="0" width="1200" height="46" fill="#000000" />
              <rect
                v-for="(rect, index) in fadeMask.nodeRects"
                :key="`focus-node-${index}`"
                :x="rect.x"
                :y="rect.y"
                :width="rect.width"
                :height="rect.height"
                :rx="rect.rx"
                fill="#000000"
              />
              <!-- 选中内部互访时：胶囊区域也镂空，让底层胶囊保持清晰 -->
              <rect
                v-if="fadeMask.pill"
                :x="fadeMask.pill.x"
                :y="fadeMask.pill.y"
                :width="fadeMask.pill.width"
                :height="fadeMask.pill.height"
                :rx="fadeMask.pill.rx"
                fill="#000000"
              />
            </template>
          </mask>

          <!-- 自环重绘专用遮罩：满白 + 胶囊位置黑色镂空，让重绘的自环线不穿过胶囊 -->
          <mask id="itsm-self-edge-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1200" :height="layout.svgH">
            <rect x="0" y="0" width="1200" :height="layout.svgH" fill="#FFFFFF" />
            <rect
              v-if="fadeMask && fadeMask.pill"
              :x="fadeMask.pill.x"
              :y="fadeMask.pill.y"
              :width="fadeMask.pill.width"
              :height="fadeMask.pill.height"
              :rx="fadeMask.pill.rx"
              fill="#000000"
            />
          </mask>
        </defs>

        <!-- 列标题：用胶囊标签包裹 -->
        <g v-for="item in COLUMN_TITLES" :key="item.text">
          <rect
            :x="item.cx - item.width / 2"
            y="13"
            :width="item.width"
            height="20"
            rx="10"
            :fill="item.center ? '#F2F5FF' : '#F5F7FA'"
            :stroke="item.center ? '#D3DDFF' : '#E4E7ED'"
            stroke-width="1"
          />
          <text
            :x="item.cx"
            y="27"
            text-anchor="middle"
            font-size="11"
            font-weight="600"
            :fill="item.center ? '#5B7FFF' : '#909399'"
            letter-spacing="0.8"
          >{{ item.text }}</text>
        </g>
        <line x1="40" y1="40" x2="1160" y2="40" stroke="#EDF2F9" stroke-width="1" stroke-dasharray="2 6" />

        <!-- 入向连线 -->
        <g
          v-for="edge in layout.leftEdges"
          :key="edge.key"
          v-memo="[edge.selected, edge.pathD, edge.stroke, edge.marker, edge.dash]"
          class="edge-group"
          :class="{ 'is-focused': edge.selected }"
          @click="emit('select-edge', edge.payload)"
        >
          <path :d="edge.pathD" fill="none" stroke="transparent" stroke-width="14" />
          <path
            class="edge-path"
            :class="{ 'flow-animate': edge.selected }"
            :d="edge.pathD"
            fill="none"
            :stroke="edge.stroke"
            :stroke-width="edge.selected ? 2.6 : 1.6"
            :stroke-dasharray="edge.dash || null"
            :marker-end="`url(#${edge.marker})`"
          />
        </g>

        <!-- 出向连线 -->
        <g
          v-for="edge in layout.rightEdges"
          :key="edge.key"
          v-memo="[edge.selected, edge.pathD, edge.stroke, edge.marker, edge.dash]"
          class="edge-group"
          :class="{ 'is-focused': edge.selected }"
          @click="emit('select-edge', edge.payload)"
        >
          <path :d="edge.pathD" fill="none" stroke="transparent" stroke-width="14" />
          <path
            class="edge-path"
            :class="{ 'flow-animate': edge.selected }"
            :d="edge.pathD"
            fill="none"
            :stroke="edge.stroke"
            :stroke-width="edge.selected ? 2.6 : 1.6"
            :stroke-dasharray="edge.dash || null"
            :marker-end="`url(#${edge.marker})`"
          />
        </g>

        <!-- 内部互访自环：胶囊在底层不透明遮住虚线；选中时线条改到遮罩之上重绘
             （重绘遮罩扣掉胶囊区域），胶囊靠镂空保持清晰，不再置顶重绘 -->
        <g
          v-if="layout.selfEdge"
          class="edge-group"
          :class="{ 'is-self-hidden': layout.selfEdge.selected }"
          @click="emit('select-edge', layout.selfEdge.payload)"
        >
          <path :d="layout.selfEdge.pathD" fill="none" stroke="transparent" stroke-width="14" />
          <path
            class="edge-path"
            :class="{ 'flow-animate': layout.selfEdge.selected }"
            :d="layout.selfEdge.pathD"
            fill="none"
            :stroke="layout.selfEdge.stroke"
            :stroke-width="layout.selfEdge.selected ? 2.6 : 1.6"
            :marker-end="`url(#${layout.selfEdge.marker})`"
          />
          <!-- 胶囊常驻：即使选中后也保留底层胶囊，始终遮住穿过它的虚线，
               避免虚线淡出期间从胶囊位置漏出来；选中时由置顶胶囊覆盖显示 -->
          <rect
            :x="layout.selfEdge.pillX - layout.selfEdge.pillW / 2"
            :y="layout.selfEdge.pillY"
            :width="layout.selfEdge.pillW"
            height="20"
            rx="10"
            :fill="layout.selfEdge.pillFill"
            :stroke="layout.selfEdge.pillStroke"
            stroke-width="1"
          />
          <text
            :x="layout.selfEdge.pillX"
            :y="layout.selfEdge.pillY + 13.5"
            text-anchor="middle"
            font-size="10"
            font-weight="500"
            :fill="layout.selfEdge.pillTextColor"
          >{{ layout.selfEdge.pillText }}</text>
        </g>

        <!-- 左侧节点：终端聚合虚拟节点 + 入向应用系统 -->
        <template v-if="layout.hasInbound">
          <g
            v-for="node in layout.leftNodes"
            :key="`node-left-${node.kind}-${node.system || node.accessType}`"
            v-memo="[node.kind, node.system, node.count, node.hasCross, node.focused, node.x, node.y]"
            class="svg-node"
            :class="{ 'is-focused': node.focused }"
            :aria-label="node.kind === 'terminal' ? `查看${node.label}明细` : `点击切换 [${node.system}] 为中心系统`"
            @mouseenter="showHoverTip($event, node.kind === 'terminal' ? `查看${node.label}明细` : `点击切换 [${node.system}] 为中心系统`)"
            @mousemove="moveHoverTip"
            @mouseleave="hideHoverTip"
            @click="node.kind === 'terminal' ? emit('select-edge', terminalPayload(node)) : emit('drill-system', node.system)"
          >
            <rect
              class="node-card"
              :x="node.x"
              :y="node.y"
              :width="NODE_W"
              :height="NODE_H"
              rx="12"
              :fill="node.fill"
              :stroke="node.border"
              stroke-width="1.3"
              :stroke-dasharray="node.dashed ? '4 3' : null"
            />
            <rect :x="node.x + 12" :y="node.y + 17" width="28" height="28" rx="8" :fill="node.iconBg" />
            <g
              :transform="`translate(${node.x + 18}, ${node.y + 23})`"
              :stroke="node.iconStroke"
              stroke-width="1.3"
              fill="none"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <template v-if="node.icon === 'app'">
                <rect x="2.8" y="2.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
                <rect x="8.8" y="2.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
                <rect x="2.8" y="8.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
                <rect x="8.8" y="8.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
              </template>
              <template v-else-if="node.icon === 'monitor'">
                <rect x="2.6" y="3.4" width="10.8" height="7.2" rx="1.3" />
                <path d="M8 10.6v2.2M5.8 13.2h4.4" />
              </template>
              <template v-else>
                <circle cx="8" cy="5.6" r="2.3" />
                <path d="M3.8 13.4a4.2 4.2 0 0 1 8.4 0" />
              </template>
            </g>
            <template v-if="node.kind === 'terminal'">
              <text :x="node.x + 50" :y="node.y + 28" font-size="11.5" font-weight="600" :fill="node.titleColor">{{ fitNodeTitle(node.label) }}</text>
              <text :x="node.x + 50" :y="node.y + 45" font-size="9.5" :fill="node.metaColor">聚合节点 · 点击查看</text>
            </template>
            <template v-else>
              <text :x="node.x + 50" :y="node.y + 28" font-size="11.5" font-weight="600" fill="#303133">{{ fitNodeTitle(node.system) }}</text>
              <text :x="node.x + 50" :y="node.y + 45" font-size="9.5" fill="#909399">
                {{ node.code }}{{ node.isCommon ? ' · 公共基础' : '' }}
              </text>
            </template>
            <!-- 右上角条数角标：点击选中该系统的访问路线，不触发下钻 -->
            <g
              class="count-badge"
              @mouseenter.stop="showBadgeTip($event, node)"
              @mousemove.stop="moveHoverTip"
              @mouseleave.stop="restoreNodeTip($event, node)"
              @click="onBadgeClick($event, node)"
            >
              <rect
                :x="node.badge.x"
                :y="node.badge.y"
                :width="node.badge.width"
                :height="node.badge.height"
                rx="9"
                :fill="node.kind === 'terminal' ? node.chipBg : node.hasCross ? '#FEE2E2' : '#F5F7FA'"
                :stroke="node.kind === 'terminal' ? node.border : node.hasCross ? '#FECDD3' : '#E3EAF3'"
                stroke-width="1"
              />
              <text
                :x="node.badge.x + node.badge.width / 2"
                :y="node.badge.y + 12.5"
                text-anchor="middle"
                font-size="10"
                font-weight="600"
                :fill="node.kind === 'terminal' ? node.chipColor : node.hasCross ? '#DC2626' : '#475569'"
              >{{ node.badge.text }}</text>
            </g>
          </g>
        </template>
        <template v-else>
          <rect :x="LEFT_X" :y="layout.centerY" :width="NODE_W" :height="NODE_H" rx="12" fill="#FAFCFE" stroke="#E3EAF3" stroke-dasharray="5 4" />
          <text :x="LEFT_X + NODE_W / 2" :y="layout.centerY + 36" text-anchor="middle" font-size="11" fill="#909399">当前筛选无入向访问</text>
        </template>

        <!-- 右侧节点：出向被调用方 -->
        <template v-if="layout.hasOutbound">
          <g
            v-for="node in layout.rightNodes"
            :key="`node-right-${node.system}`"
            v-memo="[node.system, node.count, node.hasCross, node.focused, node.x, node.y]"
            class="svg-node"
            :class="{ 'is-focused': node.focused }"
            :aria-label="`点击切换 [${node.system}] 为中心系统`"
            @mouseenter="showHoverTip($event, `点击切换 [${node.system}] 为中心系统`)"
            @mousemove="moveHoverTip"
            @mouseleave="hideHoverTip"
            @click="emit('drill-system', node.system)"
          >
            <rect
              class="node-card"
              :x="node.x"
              :y="node.y"
              :width="NODE_W"
              :height="NODE_H"
              rx="12"
              :fill="node.fill"
              :stroke="node.border"
              stroke-width="1.3"
              :stroke-dasharray="node.dashed ? '4 3' : null"
            />
            <rect :x="node.x + 12" :y="node.y + 17" width="28" height="28" rx="8" :fill="node.iconBg" />
            <g
              :transform="`translate(${node.x + 18}, ${node.y + 23})`"
              :stroke="node.iconStroke"
              stroke-width="1.3"
              fill="none"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="2.8" y="2.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
              <rect x="8.8" y="2.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
              <rect x="2.8" y="8.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
              <rect x="8.8" y="8.8" width="4.4" height="4.4" rx="1.3" fill="rgba(255,255,255,0.18)" />
            </g>
            <text :x="node.x + 50" :y="node.y + 28" font-size="11.5" font-weight="600" fill="#303133">{{ fitNodeTitle(node.system) }}</text>
            <text :x="node.x + 50" :y="node.y + 45" font-size="9.5" fill="#909399">
              {{ node.code }}{{ node.isCommon ? ' · 公共基础' : '' }}
            </text>
            <!-- 右上角条数角标：点击选中该系统的访问路线，不触发下钻 -->
            <g
              class="count-badge"
              @mouseenter.stop="showBadgeTip($event, node)"
              @mousemove.stop="moveHoverTip"
              @mouseleave.stop="restoreNodeTip($event, node)"
              @click="onBadgeClick($event, node)"
            >
              <rect
                :x="node.badge.x"
                :y="node.badge.y"
                :width="node.badge.width"
                :height="node.badge.height"
                rx="9"
                :fill="node.hasCross ? '#FEE2E2' : '#F5F7FA'"
                :stroke="node.hasCross ? '#FECDD3' : '#E3EAF3'"
                stroke-width="1"
              />
              <text
                :x="node.badge.x + node.badge.width / 2"
                :y="node.badge.y + 12.5"
                text-anchor="middle"
                font-size="10"
                font-weight="600"
                :fill="node.hasCross ? '#DC2626' : '#475569'"
              >{{ node.badge.text }}</text>
            </g>
          </g>
        </template>
        <template v-else>
          <rect :x="RIGHT_X" :y="layout.centerY" :width="NODE_W" :height="NODE_H" rx="12" fill="#FAFCFE" stroke="#E3EAF3" stroke-dasharray="5 4" />
          <text :x="RIGHT_X + NODE_W / 2" :y="layout.centerY + 36" text-anchor="middle" font-size="11" fill="#909399">当前筛选无出向调用</text>
        </template>

        <!-- 中心系统节点（最后绘制，保证图层在最上方）；点击可取消路线聚焦 -->
        <g
          ref="centerNodeRef"
          class="svg-node center-node"
          :class="{ 'is-focused': layout.hasSelection }"
          aria-label="点击恢复全部路线"
          @mouseenter="showHoverTip($event, '点击恢复全部路线')"
          @mousemove="moveHoverTip"
          @mouseleave="hideHoverTip"
          @click="emit('clear-focus')"
        >
          <rect
            :x="CENTER_X - 7"
            :y="layout.centerY - 7"
            :width="NODE_W + 14"
            :height="NODE_H + 14"
            rx="18"
            fill="rgba(91, 127, 255, 0.08)"
          />
          <rect
            class="node-card"
            :x="CENTER_X"
            :y="layout.centerY"
            :width="NODE_W"
            :height="NODE_H"
            rx="13"
            fill="url(#itsm-center-surface)"
            stroke="#4A6EE0"
            stroke-width="1.4"
          />
          <rect :x="CENTER_X + 12" :y="layout.centerY + 17" width="28" height="28" rx="8" fill="rgba(255,255,255,0.18)" />
          <g
            :transform="`translate(${CENTER_X + 18}, ${layout.centerY + 23})`"
            stroke="#FFFFFF"
            stroke-width="1.3"
            fill="none"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="8" cy="8" r="1.7" />
            <path d="M8 3.4v1.9M8 10.7v1.9M3.4 8h1.9M10.7 8h1.9" />
          </g>
          <text :x="CENTER_X + 50" :y="layout.centerY + 28" font-size="11.5" font-weight="700" fill="#FFFFFF">{{ fitNodeTitle(centerMeta.system || '-', 86, 11.5) }}</text>
          <text :x="CENTER_X + 50" :y="layout.centerY + 45" font-size="9.5" fill="#DBEAFE">{{ centerMeta.code || '-' }} · 中心系统</text>
          <rect :x="CENTER_X + NODE_W - 70" :y="layout.centerY + 8" width="62" height="20" rx="10" fill="#FFFFFF" />
          <text :x="CENTER_X + NODE_W - 39" :y="layout.centerY + 21.5" text-anchor="middle" font-size="10" font-weight="700" :fill="envColor">{{ envLabel || '-' }}</text>
        </g>

        <!-- 聚焦遮罩层：一块半透明遮罩 + 镂空卡片，只重绘这一层，不影响 200+ 个节点/连线。
             始终渲染，靠 opacity 过渡完成进入/取消聚焦的淡入淡出 -->
        <rect
          class="focus-dim"
          :class="{ 'is-on': layout.hasSelection }"
          x="0"
          y="0"
          width="1200"
          :height="layout.svgH"
          fill="#F1F5F9"
          fill-opacity="0.78"
          mask="url(#itsm-focus-mask)"
          pointer-events="none"
        />

        <!-- 选中的路线在遮罩之上按原始轮廓重绘：线条与箭头完整清晰，不牵连相邻线路
             重绘层与遮罩同步淡入淡出；取消选中时保留 fadeEdges 直到淡出结束 -->
        <g
          class="focus-edge-layer"
          :class="{ 'is-on': layout.hasSelection }"
          pointer-events="none"
        >
          <g
            v-for="edge in fadeEdges"
            :key="`focus-edge-${edge.key}`"
          >
            <path
              class="edge-path flow-animate"
              :d="edge.pathD"
              fill="none"
              stroke="#5B7FFF"
              stroke-width="2.6"
              :marker-end="`url(#${edge.marker})`"
              :mask="edge.key === 'self' ? 'url(#itsm-self-edge-mask)' : undefined"
            />
          </g>
        </g>

        <!-- 条数角标悬停高亮：在遮罩之上重绘高亮框与文字，选中其他路线时也清晰可见 -->
        <g v-if="hoverBadge" pointer-events="none">
          <rect
            :x="hoverBadge.x"
            :y="hoverBadge.y"
            :width="hoverBadge.width"
            :height="hoverBadge.height"
            rx="9"
            fill="#E4EAFF"
            stroke="#5B7FFF"
            stroke-width="1.6"
          />
          <text
            :x="hoverBadge.x + hoverBadge.width / 2"
            :y="hoverBadge.y + 12.5"
            text-anchor="middle"
            font-size="10"
            font-weight="700"
            fill="#4A6EE0"
          >{{ hoverBadge.text }}</text>
        </g>
      </svg>
    </div>
    </el-scrollbar>

    <div class="graph-legend">
      <div class="legend-items">
        <span class="legend-item"><span class="dot-sample dot-center"></span>当前选中系统</span>
        <span class="legend-item"><span class="dot-sample dot-app"></span>上下游应用系统</span>
        <span class="legend-item"><span class="dot-sample dot-common"></span>公共基础系统</span>
        <span class="legend-item"><span class="line-sample line-solid"></span>应用系统间访问</span>
        <span class="legend-item"><span class="line-sample line-dashed-term"></span>终端聚合访问(固定/自定义)</span>
        <span class="legend-item"><span class="line-sample line-dashed-danger"></span>跨环境违规/异常访问告警</span>
      </div>
      <div
        class="legend-tip"
        title="系统归属：发起方系统 = 中心系统 或 响应方系统 = 中心系统；环境：所属环境 / 发起方环境 / 响应方环境任一端命中即保留（含跨环境）；方向：入向/出向；折叠公共基础、关键字反查均在浏览器本地完成"
      >
        显示口径：与「当前中心系统」直接相连的系统（入向或出向）；支持环境 / 方向 / 折叠 / 关键字过滤
      </div>
    </div>

    <div
      v-if="hoverTip.visible"
      class="svg-hover-tip"
      :class="{ 'is-centered': hoverTip.centered }"
      :style="{ left: `${hoverTip.left}px`, top: `${hoverTip.top}px` }"
    >{{ hoverTip.text }}</div>
  </div>
</template>

<style scoped>
.topology-graph {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  position: relative;
}

/* 已选路线：顶部居中面板，每条路线占一行 */
.graph-selected-bar {
  position: absolute;
  /* 顶部悬浮面板，与画布顶部留白对齐 */
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  min-width: 240px;
  max-width: 520px;
  padding: 8px 10px;
  /* 淡蓝紫渐变 + 磨砂玻璃 */
  background:
    linear-gradient(135deg, rgba(91, 127, 255, 0.16) 0%, rgba(118, 75, 162, 0.16) 100%),
    rgba(255, 255, 255, 0.35);
  backdrop-filter: blur(12px) saturate(140%);
  -webkit-backdrop-filter: blur(12px) saturate(140%);
  border: none;
  border-radius: 8px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.55),
    0 2px 10px rgba(15, 23, 42, 0.08);
  font-size: 12px;
  color: #4a6ee0;
  font-weight: 500;
}

/* 尺寸变化动画进行中：裁切内容，避免从旧高度撑开时子元素溢出面板；
   同时禁止子项在固定高度下被 flex 压缩，保证内容随面板一起被“揭开” */
.graph-selected-bar.is-resizing {
  overflow: hidden;
  will-change: width, height;
}

.graph-selected-bar.is-resizing > * {
  flex-shrink: 0;
}

/* 宽度动画期间列表按最终宽度排版、超出部分由面板裁切，
   避免每一帧重新计算省略号位置导致文本跳变 */
.graph-selected-bar.is-resizing .selected-routes {
  width: var(--bar-routes-w);
  flex-shrink: 0;
}

.graph-selected-bar::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 8px;
  padding: 2px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  pointer-events: none;
}

.selected-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.selected-title {
  color: #606266;
  font-weight: 600;
  white-space: nowrap;
  line-height: 18px;
}

.selected-routes {
  max-height: 110px;
}

.selected-routes-inner {
  display: flex;
  flex-direction: column;
  gap: 4px;
  /* 与右侧滚动条保持 10px 距离 */
  padding-right: 10px;
}

/* 细滚动条：使用按钮主题蓝紫渐变 */
.selected-routes :deep(.el-scrollbar__wrap) {
  overflow-x: hidden;
}

.selected-routes :deep(.el-scrollbar__bar.is-vertical) {
  width: 4px;
}

.selected-routes :deep(.el-scrollbar__thumb) {
  background: linear-gradient(180deg, #5b7fff 0%, #764ba2 100%);
  opacity: 1;
}

.selected-routes :deep(.el-scrollbar__thumb:hover) {
  background: linear-gradient(180deg, #6f8fff 0%, #8a5fb8 100%);
}

/* 单条路线：上→中→下连成一条，中心系统加粗高亮 */
.route-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  white-space: nowrap;
  line-height: 18px;
}

.route-node {
  overflow: hidden;
  text-overflow: ellipsis;
  color: #4a6ee0;
}

.route-node.is-center {
  flex-shrink: 0;
  color: #5b7fff;
  font-weight: 700;
  max-width: 180px;
}

/* 内部互访（自环）：两端系统名限宽省略，中间用 ⟲ 连接 */
.route-node--self {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #4a6ee0;
}

.route-loop {
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 18px;
  color: #5b7fff;
}

/* 内部互访徽标：与面板主题色一致的小胶囊 */
.route-self-badge {
  flex-shrink: 0;
  margin-left: 2px;
  padding: 0 6px;
  border-radius: 4px;
  background: #f2f5ff;
  border: 1px solid #d3ddff;
  color: #5b7fff;
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
}

.route-arrow {
  flex-shrink: 0;
  color: #FA8C16;
}

/* 路线条数统计：主题蓝小胶囊，固定行高与标题对齐；未选择时置灰 */
.route-count {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 8px;
  border-radius: 9px;
  background: #f2f5ff;
  border: 1px solid #d3ddff;
  color: #5b7fff;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.route-count.is-empty {
  background: #f5f7fa;
  border-color: #e4e7ed;
  color: #909399;
}

.selected-clear-btn {
  flex-shrink: 0;
  margin-left: auto;
  height: 22px;
  padding: 0 10px;
  border: none;
  border-radius: 5px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 1px 3px rgba(91, 127, 255, 0.3);
  transition: box-shadow 0.2s ease, transform 0.2s ease, filter 0.2s ease;
}

.selected-clear-btn:not(:disabled):hover {
  transform: translateY(-1px);
  box-shadow: 0 3px 8px rgba(91, 127, 255, 0.42);
  filter: brightness(1.03);
}

.selected-clear-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
  box-shadow: none;
}

/* 缩放控制：一体化竖向胶囊——中性按键 + 唯一主题蓝读数，安静而精致 */
.graph-zoom-bar {
  position: absolute;
  top: 50%;
  right: 16px;
  transform: translateY(-50%);
  z-index: 5;
  display: inline-flex;
  flex-direction: column;
  align-items: stretch;
  width: 46px;
  box-sizing: border-box;
  padding: 3px 3px 4px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px) saturate(140%);
  -webkit-backdrop-filter: blur(8px) saturate(140%);
  border: none;
  border-radius: 12px;
  box-shadow:
    inset 0 0 0 1px #e5e9f0,
    0 1px 2px rgba(16, 24, 40, 0.04),
    0 6px 20px rgba(16, 24, 40, 0.1),
    0 12px 32px rgba(16, 24, 40, 0.08);
  transition: box-shadow 0.2s ease;
}

/* 悬停：描边加深 + 阴影抬升，强化浮起感（不做位移，避免跳动） */
.graph-zoom-bar:hover {
  box-shadow:
    inset 0 0 0 1px #d8dee9,
    0 2px 4px rgba(16, 24, 40, 0.05),
    0 10px 28px rgba(16, 24, 40, 0.13),
    0 18px 40px rgba(16, 24, 40, 0.1);
}

/* 统一按键：无底色，悬停淡灰、图标变主题蓝，作为唯一的交互反馈色 */
.zoom-step-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #4b5563;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.zoom-step-btn:hover:not(:disabled) {
  background: #f2f5fa;
  color: #3357d6;
}

.zoom-step-btn:disabled {
  color: #cdd3dd;
  cursor: not-allowed;
}

/* 读数行：与按钮同宽同态（整行 40px），不另开凸出的输入框；上下发丝线由相邻按钮承担 */
.zoom-value-input {
  width: 100%;
  height: 28px;
  padding: 0 2px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #4a6ee0;
  font-size: 14px;
  font-weight: 700;
  font-family: inherit;
  line-height: 28px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  outline: none;
  cursor: text;
  box-sizing: border-box;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}

.zoom-value-input:hover {
  background: #f2f5fa;
}

.zoom-value-input:focus {
  background: #ffffff;
  box-shadow: inset 0 0 0 1px #5b7fff;
}

/* 行间发丝线：加减键各承担一条，读数行保持与按钮等宽的整行 hover 区 */
.zoom-step-btn:first-child {
  border-bottom: 1px solid #eef1f6;
}

.zoom-value-input + .zoom-step-btn {
  border-top: 1px solid #eef1f6;
}

/* 缩放与工具之间的分组线 */
.zoom-divider {
  width: 100%;
  height: 1px;
  margin: 2px 0;
  background: #eef1f6;
}

/* 工具键：与步进键同一种中性样式，悬停同样亮起主题蓝 */
.zoom-reset-btn,
.zoom-center-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #4b5563;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.zoom-reset-btn:hover,
.zoom-center-btn:hover {
  background: #f2f5fa;
  color: #3357d6;
}

/* 按下：只加深底色，不位移 */
.zoom-step-btn:not(:disabled):active,
.zoom-reset-btn:active,
.zoom-center-btn:active {
  background: #e9eef6;
}

/* 键盘可达：内收焦点环，避免被胶囊裁切 */
.zoom-step-btn:focus-visible,
.zoom-reset-btn:focus-visible,
.zoom-center-btn:focus-visible {
  outline: 2px solid rgba(91, 127, 255, 0.5);
  outline-offset: -2px;
}

.zoom-step-btn svg,
.zoom-reset-btn svg,
.zoom-center-btn svg {
  display: block;
}

/* 占满模式：画布与空态都拉伸到剩余高度 */
.topology-graph.is-fill {
  flex: 1;
}

.topology-graph.is-fill .graph-empty {
  flex: 1;
  height: auto;
  min-height: 240px;
}

.graph-scrollbar {
  width: 100%;
  /* 高度随卡片剩余空间自适应（双栏时由页面把两张卡片平分），不再写死 430px */
  flex: 1;
  min-height: 0;
}

.graph-scrollbar :deep(.el-scrollbar__view) {
  display: block;
}

/* 细滚动条，与页面风格一致 */
.graph-scrollbar :deep(.el-scrollbar__bar.is-horizontal) {
  height: 8px;
}

.graph-scrollbar :deep(.el-scrollbar__bar.is-vertical) {
  width: 8px;
}

.graph-scrollbar :deep(.el-scrollbar__thumb) {
  background-color: rgba(100, 116, 139, 0.35);
}

.graph-scrollbar :deep(.el-scrollbar__thumb:hover) {
  background-color: rgba(100, 116, 139, 0.55);
}

.graph-empty {
  /* 与有数据时的滚动区同样铺满剩余高度，保证空态与有数据时卡片高度一致 */
  flex: 1;
  min-height: 0;
  height: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: #fcfdff;
  background-image: radial-gradient(#e9eef6 1px, transparent 1px);
  background-size: 18px 18px;
}

.graph-canvas {
  width: 100%;
  margin: 0 auto;
  /* 预留顶部空间，避免已选路线浮层遮挡列标题 */
  padding-top: 34px;
  box-sizing: border-box;
  /* 节点较少时也铺满固定高度的拓扑区，背景点阵不留白 */
  min-height: 430px;
  background-color: #fcfdff;
  background-image: radial-gradient(#e9eef6 1px, transparent 1px);
  background-size: 18px 18px;
  transition: width 0.2s ease;
}

.topology-svg {
  display: block;
  width: 100%;
  height: auto;
  margin: 0 auto;
  user-select: none;
  transition: width 0.2s ease;
}

/* 分隔条拖拽中：缩放即时生效，避免画布宽度过渡让图内容落后于分隔条 */
.topology-graph.is-split-dragging .graph-canvas,
.topology-graph.is-split-dragging .topology-svg {
  transition: none;
}

.svg-node {
  cursor: pointer;
}

.svg-node.center-node:hover .node-card {
  filter: drop-shadow(0 8px 18px rgba(91, 127, 255, 0.28));
}

/* 聚焦模式：由顶部一层遮罩统一变暗，不再逐个节点/连线改 opacity */

/* 聚焦遮罩与重绘线：透明度过渡，和取消选中时的淡出时长对应 */
.focus-dim,
.focus-edge-layer {
  opacity: 0;
  transition: opacity 0.26s ease;
}

.focus-dim.is-on,
.focus-edge-layer.is-on {
  opacity: 1;
}

/* 聚焦节点用浅蓝描边强调，不用 drop-shadow 滤镜（大图切换时会触发整张 SVG 重绘）；
   描边同样做过渐变，避免选中/取消时边框突变 */
.node-card {
  transition: stroke 0.26s ease, stroke-width 0.26s ease;
}

.svg-node.is-focused:not(.center-node) .node-card {
  stroke: #B0C2FF;
  stroke-width: 1.8;
}

.edge-group {
  cursor: pointer;
}

/* 右上角条数角标：默认中性小胶囊，hover 浅蓝提示可点击选中路线 */
.count-badge {
  cursor: pointer;
}

.count-badge rect {
  transition: fill 0.15s ease, stroke 0.15s ease;
}

.count-badge:hover rect {
  fill: #E4EAFF;
  stroke: #B0C2FF;
}

.count-badge:hover text {
  fill: #4A6EE0;
}

/* 聚焦模式下其他连线由遮罩淡化 */

.edge-path {
  transition: stroke-width 0.15s ease, stroke 0.15s ease, opacity 0.26s ease;
}

.edge-group:hover .edge-path {
  stroke-width: 2.4;
}

/* 聚焦时选中的路线在遮罩层之上按原轮廓重绘，底层同一条线隐藏，避免虚线动画相位不同产生重影；
   自环选中时底层线同样隐藏，由遮罩之上的重绘线负责显示 */
.edge-group.is-focused .edge-path,
.edge-group.is-self-hidden .edge-path {
  opacity: 0;
}

@keyframes itsmDashFlow {
  /* 位移必须是虚线周期（8 + 6 = 14）的整数倍，否则每次循环结束会跳回，看起来像重新开始 */
  to {
    stroke-dashoffset: -28;
  }
}

.flow-animate {
  stroke-dasharray: 8 6;
  animation: itsmDashFlow 1s linear infinite;
}

.graph-legend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  flex-shrink: 0;
  gap: 8px 18px;
  padding: 10px 18px;
  border-top: 1px solid #eef2f7;
  background: #fbfcff;
  font-size: 11px;
  color: #909399;
}

.legend-items {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dot-sample {
  width: 9px;
  height: 9px;
  border-radius: 3px;
  display: inline-block;
}

.dot-center {
  background: #5b7fff;
}

.dot-app {
  background: linear-gradient(135deg, #eef4ff 0%, #f5f0ff 100%);
  border: 1.5px solid #d3ddf7;
}

.dot-common {
  background: linear-gradient(135deg, #eef4ff 0%, #f5f0ff 100%);
  border: 1.5px dashed #c4d2ec;
}

.line-sample {
  width: 22px;
  height: 2px;
  display: inline-block;
}

.line-solid {
  background: #9aa9bc;
}

.line-dashed-term {
  height: 0;
  border-top: 2px dashed #14b8a6;
}

.line-dashed-danger {
  height: 0;
  border-top: 2px dashed #ef4444;
}

.legend-tip {
  color: #909399;
}

/* 卡片悬停提示：与页面主按钮一致的蓝紫渐变主题 */
.svg-hover-tip {
  position: fixed;
  z-index: 3000;
  max-width: 360px;
  padding: 6px 10px;
  border-radius: 8px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgba(91, 127, 255, 0.35);
  pointer-events: none;
}

/* 工具条按钮提示：水平居中在鼠标正下方 */
.svg-hover-tip.is-centered {
  transform: translateX(-50%);
}
</style>
