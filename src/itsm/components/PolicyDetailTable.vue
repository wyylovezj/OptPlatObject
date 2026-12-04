<script setup>
/**
 * @author： 魏阳阳
 * @desc：ITSM 网络访问关系拓扑 - 分类型策略明细表（应用间/固定终端/自定义终端）
 * @date： 2026-11-23
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { envLabel } from '../constants.js'
import ItsmEmptyState from './ItsmEmptyState.vue'
import ItsmViewIcon from './ItsmViewIcon.vue'

const props = defineProps({
  policies: { type: Array, default: () => [] },
  tabs: { type: Array, default: () => [] },
  activeTab: { type: String, default: '' },
  selectedEdges: { type: Array, default: () => [] },
  keyword: { type: String, default: '' },
  centerSystem: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  // 是否展示表格内搜索框（仅“仅明细表”视图开启；反查关键字仍由 keyword 控制）
  showSearch: { type: Boolean, default: false },
})
const emit = defineEmits(['update:activeTab'])

// ===== Tab 滑动下划线：与“所属环境”分段开关一致，切换时平滑过渡 =====
const tabsRef = ref(null)
const tabInk = ref({ left: 0, width: 0 })

function syncTabInk() {
  const el = tabsRef.value
  if (!el) return
  const items = el.querySelectorAll('.tab-item')
  const index = props.tabs.findIndex((tab) => tab === props.activeTab)
  const item = items[index >= 0 ? index : 0]
  tabInk.value = item
    ? { left: item.offsetLeft, width: item.offsetWidth }
    : { left: 0, width: 0 }
}

watch(() => props.activeTab, () => syncTabInk(), { flush: 'post' })
watch(() => props.tabs.length, () => syncTabInk(), { flush: 'post' })

let tabInkObserver = null
onMounted(() => {
  syncTabInk()
  if (typeof ResizeObserver !== 'undefined') {
    tabInkObserver = new ResizeObserver(syncTabInk)
    if (tabsRef.value) tabInkObserver.observe(tabsRef.value)
  }
  window.addEventListener('resize', syncTabInk)
})
onBeforeUnmount(() => {
  if (tabInkObserver) tabInkObserver.disconnect()
  window.removeEventListener('resize', syncTabInk)
  if (cursorTipTimer) clearTimeout(cursorTipTimer)
})

// ===== 点击复制：点文本即复制；悬停提示与结果提示均跟随鼠标、样式与页面主题一致 =====
// type: hover（悬停提示）/ success（已复制）/ error（失败）
const cursorTip = ref({ visible: false, text: '', type: 'hover', x: 0, y: 0 })
const tipRef = ref(null)
let cursorTipTimer = null

// 提示框放在指针右下方，并避免超出视口
function clampTip(event) {
  const x = Number(event?.clientX) || 0
  const y = Number(event?.clientY) || 0
  return {
    x: Math.min(x + 12, window.innerWidth - 130),
    y: Math.min(y + 18, window.innerHeight - 28),
  }
}

// 提示框位置（复制类短提示）：跟随鼠标右下方
function tipPosition(event, text) {
  const x = Number(event?.clientX) || 0
  const y = Number(event?.clientY) || 0
  const value = String(text ?? '')
  const tipWidth = Math.min(value.length * 12 + 24, 640)
  return {
    x: Math.min(x + 12, Math.max(12, window.innerWidth - tipWidth - 16)),
    y: Math.min(y + 18, window.innerHeight - 28),
  }
}

// 单元格锚定位置：水平居中于单元格，上方空间不够时自动放到单元格下方
function cellTipPosition(rect, text) {
  const value = String(text ?? '')
  // 与 CSS 的 min-width / max-width 保持一致（200 ~ 640px），避让计算才准确
  const tipWidth = Math.min(Math.max(value.length * 12 + 24, 200), 640)
  const half = tipWidth / 2
  const centerX = rect.left + rect.width / 2
  const x = Math.min(Math.max(centerX, half + 12), window.innerWidth - half - 12)
  const above = rect.top > 110
  return {
    x,
    y: above ? rect.top - 9 : rect.bottom + 9,
    placement: above ? 'cell-top' : 'cell-bottom',
  }
}

function showHoverTip(event, text) {
  if (cursorTipTimer) {
    clearTimeout(cursorTipTimer)
    cursorTipTimer = null
  }
  const value = String(text ?? '')
  cursorTip.value = {
    visible: true,
    text: value,
    type: 'hover',
    placement: 'bottom',
    ...tipPosition(event, value),
  }
}

// 长文本悬停：提示定位到对应单元格正上方，并从单元格方向向上展开
function showTruncatedTip(event, text) {
  const el = event.currentTarget
  if (!el || !text) return
  if (el.scrollWidth <= el.clientWidth + 1) return
  // 清掉可能还在计时的复制提示，避免它到时把长文本提示一起隐藏
  if (cursorTipTimer) {
    clearTimeout(cursorTipTimer)
    cursorTipTimer = null
  }
  const cell = el.closest('td') || el
  const rect = cell.getBoundingClientRect()
  cursorTip.value = {
    visible: true,
    text: String(text),
    type: 'hover',
    ...cellTipPosition(rect, text),
  }
}

// 指针移动：只有鼠标跟随类提示（复制）需要更新位置
function moveHoverTip(event) {
  if (!cursorTip.value.visible || !tipRef.value) return
  if (cursorTip.value.placement !== 'bottom') return
  const { x, y } = tipPosition(event, cursorTip.value.text)
  tipRef.value.style.left = `${x}px`
  tipRef.value.style.top = `${y}px`
}

function hideHoverTip() {
  if (cursorTip.value.type !== 'hover') return
  cursorTip.value = { ...cursorTip.value, visible: false }
}

function showCopyTip(event, text, ok = true) {
  cursorTip.value = { ...clampTip(event), visible: true, text, type: ok ? 'success' : 'error', placement: 'bottom' }
  if (cursorTipTimer) clearTimeout(cursorTipTimer)
  cursorTipTimer = setTimeout(() => {
    cursorTip.value = { ...cursorTip.value, visible: false }
  }, 900)
}

// 悬停提示文案：有值提示可复制，无值提示无内容
function copyHint(value, label) {
  const text = String(value ?? '').trim()
  return text && text !== '-' ? `点击复制${label}` : '暂无可复制内容'
}

// 非 HTTPS 或浏览器不支持 Clipboard API 时的回退方案
function fallbackCopy(text) {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '-1000px'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(area)
  return ok
}

async function copyCell(event, value) {
  const text = String(value ?? '').trim()
  if (!text || text === '-') {
    showCopyTip(event, '无可复制内容', false)
    return
  }
  let ok = false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      ok = true
    }
  } catch {
    ok = false
  }
  if (!ok) ok = fallbackCopy(text)
  showCopyTip(event, ok ? '已复制' : '复制失败', ok)
}

// 表格内搜索：只对当前已展示数据做红色高亮，不过滤任何行
const tableSearch = ref('')
const searchTerm = computed(() => tableSearch.value.trim())
// 离开“仅明细表”视图时清空搜索，避免下次进入残留高亮
watch(() => props.showSearch, (visible) => {
  if (!visible) tableSearch.value = ''
})

const appTab = computed(() => props.tabs[0] || '')

// Tab 与路线类型对应：应用间访问对应 app/self，后两个 Tab 对应终端聚合类型
function terminalTypeOfTab(tab) {
  const [, fixedTab, customTab] = props.tabs
  if (tab === fixedTab) return 'fixed'
  if (tab === customTab) return 'custom'
  return ''
}

// 已选路线的行匹配器：应用间取并集 + 内部互访；未选应用路线时返回 null
const selectionMatcher = computed(() => {
  const edges = props.selectedEdges || []
  const appPairs = new Set(
    edges.filter((edge) => edge.type === 'app').map((edge) => `${edge.from}|${edge.to}`)
  )
  const hasSelf = edges.some((edge) => edge.type === 'self')
  if (!appPairs.size && !hasSelf) return null
  return (item) => appPairs.has(`${item.initiatorSystem}|${item.responderSystem}`)
    || (hasSelf
      && item.initiatorSystem === props.centerSystem
      && item.responderSystem === props.centerSystem)
})

// 当前 Tab 下与已选路线匹配的行：未选路线时展示全部，选中后只保留选中路线的策略
function selectedRowsOfTab(tab, rows) {
  const edges = props.selectedEdges || []
  if (!edges.length) return rows
  if (tab === appTab.value) {
    const matcher = selectionMatcher.value
    return matcher ? rows.filter(matcher) : []
  }
  const type = terminalTypeOfTab(tab)
  return type && edges.some((edge) => edge.type === type) ? rows : []
}

// 各 Tab 的策略数量：选中路线后同步为选中路线命中的策略条数，而非全部条数
const tabCounts = computed(() => {
  const counts = {}
  props.tabs.forEach((tab) => {
    const rows = props.policies.filter((item) => item.accessType === tab)
    counts[tab] = selectedRowsOfTab(tab, rows).length
  })
  return counts
})

// 明细过滤：先按访问用途 Tab，再按已选路线（支持多选，任一命中即保留）
const filteredRows = computed(() => {
  const rows = props.policies.filter((item) => item.accessType === props.activeTab)
  return selectedRowsOfTab(props.activeTab, rows)
})

// 分页：每页 50 条
const PAGE_SIZE = 50
const currentPage = ref(1)

// 当前页数据（表格只渲染当前页，避免一次性渲染上千行）
const pagedRows = computed(() => {
  const start = (currentPage.value - 1) * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

// 切换 Tab、连线聚焦或查询结果变化后回到第一页
watch(filteredRows, () => {
  if (currentPage.value !== 1) currentPage.value = 1
})

// 序号跨页连续：第二页从 51 开始
function indexMethod(index) {
  return (currentPage.value - 1) * PAGE_SIZE + index + 1
}

// 表格高度交由父容器 CSS 控制（height="100%"），
// 避免视图切换的推拉动画期间因测量高度反复变化导致 el-table 重排/滚动位置重置

// 跨环境判定：发起方环境与响应方环境不一致
function isCrossEnv(row) {
  return Boolean(row.initiatorEnv && row.responderEnv && row.initiatorEnv !== row.responderEnv)
}

// 行样式：跨环境异常行整行浅红预警
function rowClassName({ row }) {
  return isCrossEnv(row) ? 'itsm-row-cross' : ''
}

// 环境徽标样式（环境码与接口字段保持一致；test 为历史编码，归入集成测试）
function envClass(env) {
  if (env === 'prod') return 'env-prod'
  if (env === 'prerelease') return 'env-pre'
  if (env === 'zb') return 'env-zb'
  if (env === 'uat') return 'env-uat'
  if (env === 'other') return 'env-other'
  if (env === 'dev') return 'env-dev'
  return 'env-sit'
}

// 访问用途徽标样式
function accessTypeClass(type) {
  if (type === '固定终端访问') return 'type-fixed'
  if (type === '自定义终端访问') return 'type-custom'
  return 'type-app'
}

// 空值统一展示默认占位 "-"
function display(value) {
  return value === null || value === undefined || value === '' ? '-' : value
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]))
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 关键字高亮：先转义再包裹命中片段，避免描述中的特殊字符破坏结构；
// 一次分词同时处理“反查关键词（黄）”与“表格内搜索（红）”，避免二次正则套叠破坏标签
function highlight(value) {
  const raw = String(value ?? '')
  const kw = (props.keyword || '').trim()
  const sk = searchTerm.value
  if (!kw && !sk) return escapeHtml(raw)

  // 去重后按长度倒序，保证长词优先匹配
  const terms = []
  const seen = new Set()
  ;[sk, kw].forEach((term) => {
    const key = term.toLowerCase()
    if (term && !seen.has(key)) {
      seen.add(key)
      terms.push(term)
    }
  })
  terms.sort((a, b) => b.length - a.length)

  const regex = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi')
  let html = ''
  let last = 0
  let match = regex.exec(raw)
  while (match) {
    html += escapeHtml(raw.slice(last, match.index))
    const hit = match[0]
    // 搜索词优先判定，两种关键词重合时显示红色
    const cls = sk && hit.toLowerCase() === sk.toLowerCase() ? 'search-text' : 'highlight-text'
    html += `<span class="${cls}">${escapeHtml(hit)}</span>`
    last = match.index + hit.length
    match = regex.exec(raw)
  }
  return html + escapeHtml(raw.slice(last))
}
</script>

<template>
  <div class="policy-detail">
    <div class="tabs-bar">
      <div ref="tabsRef" class="tabs">
        <!-- 明细表徽标：与页头视图类型图标同一套视觉 -->
        <ItsmViewIcon mode="table" :size="20" title="访问类型明细" class="tabs-icon" />
        <div
          v-for="tab in tabs"
          :key="tab"
          class="tab-item"
          :class="{ active: activeTab === tab }"
          @click="emit('update:activeTab', tab)"
        >
          <span class="tab-label">{{ tab }}</span>
          <span class="tab-count">{{ tabCounts[tab] || 0 }}</span>
        </div>
        <!-- 滑动下划线：位置/宽度由当前 Tab 实测，切换时平滑滑过去 -->
        <span
          class="tab-ink"
          :class="{ 'is-ready': tabInk.width > 0 }"
          :style="{ transform: `translateX(${tabInk.left}px)`, width: `${tabInk.width}px` }"
        ></span>
      </div>

      <!-- 表格内搜索：与分页同一行、水平居中；仅红色高亮，不过滤数据 -->
      <div v-if="showSearch" class="table-search">
        <el-input
          v-model="tableSearch"
          class="table-search-input"
          placeholder="在当前表格中搜索（仅高亮）"
          clearable
        >
          <template #prefix>
            <!-- 与筛选栏反查框同款的现代风搜索图标 -->
            <svg class="table-search-icon" viewBox="0 0 24 24" aria-hidden="true">
              <defs>
                <linearGradient id="itsm-table-search-grad" x1="0" y1="0" x2="1" y2="1">
                  <stop stop-color="#bccdff" />
                  <stop offset="1" stop-color="#e2d7ff" />
                </linearGradient>
              </defs>
              <circle cx="10.4" cy="10.4" r="6.9" fill="url(#itsm-table-search-grad)" stroke="#5b7fff" stroke-width="1.9" />
              <path d="M15.6 15.6 20 20" fill="none" stroke="#5b7fff" stroke-width="2.3" stroke-linecap="round" />
            </svg>
          </template>
        </el-input>
      </div>

      <div class="tabs-right">
        <!-- 分页：位于 Tab 标题行最右侧，左侧为总条数 -->
        <span v-if="filteredRows.length" class="pagination-total">共 {{ filteredRows.length }} 条</span>
        <el-pagination
          v-if="filteredRows.length"
          v-model:current-page="currentPage"
          :page-size="PAGE_SIZE"
          :total="filteredRows.length"
          :pager-count="5"
          size="small"
          layout="prev, pager, next"
          background
        />
      </div>
    </div>

    <div class="table-wrap">
      <div class="table-scroll">
      <el-table
        :data="pagedRows"
        height="100%"
        :row-class-name="rowClassName"
        :header-cell-style="{ textAlign: 'center', fontSize: '12px', fontWeight: '600' }"
        :cell-style="{ textAlign: 'center' }"
        v-loading="loading"
        element-loading-text="数据加载中..."
        border
      >
        <!-- 序号列：跨页连续编号（第 2 页从 51 开始） -->
        <el-table-column label="序号" type="index" width="50" align="center" :index="indexMethod" />

        <el-table-column label="ITSM 工单号" min-width="70">
          <template #default="{ row }">
            <!-- 有 orderURL：新标签页打开 ITSM 工单；无链接时退化为点击复制 -->
            <a
              v-if="row.orderURL"
              class="mono ticket-link ellipsis-text"
              :href="row.orderURL"
              target="_blank"
              rel="noopener noreferrer"
              @mouseenter="showHoverTip($event, '点击在新标签页打开工单')"
              @mousemove="moveHoverTip($event)"
              @mouseleave="hideHoverTip"
              v-html="highlight(display(row.ticketId))"
            ></a>
            <span
              v-else
              class="mono copy-text ellipsis-text"
              @mouseenter="showHoverTip($event, copyHint(row.ticketId, '工单号'))"
              @mousemove="moveHoverTip($event)"
              @mouseleave="hideHoverTip"
              @click.stop="copyCell($event, row.ticketId)"
              v-html="highlight(display(row.ticketId))"
            ></span>
          </template>
        </el-table-column>

        <el-table-column label="所属环境" min-width="80">
          <template #default="{ row }">
            <div class="env-cell">
              <!-- 跨环境策略：所属环境列拆为“跨环境”徽标 + 流向，避免长胶囊在窄列被裁切 -->
              <template v-if="isCrossEnv(row)">
                <span class="alert-pill">跨环境</span>
                <span class="alert-route">{{ envLabel(row.initiatorEnv) || '-' }}→{{ envLabel(row.responderEnv) || '-' }}</span>
              </template>
              <span v-else class="env-badge" :class="envClass(row.env)">{{ envLabel(row.env) || '-' }}</span>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="访问用途" min-width="60">
          <template #default="{ row }">
            <span class="type-badge" :class="accessTypeClass(row.accessType)">{{ row.accessType || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column min-width="70">
          <template #header>
            访问发起方 (IP/网段)
          </template>
          <template #default="{ row }">
            <span
              class="mono copy-text"
              @mouseenter="showHoverTip($event, copyHint(row.initiator, '访问发起方 IP'))"
              @mousemove="moveHoverTip($event)"
              @mouseleave="hideHoverTip"
              @click.stop="copyCell($event, row.initiator)"
              v-html="highlight(display(row.initiator))"
            ></span>
          </template>
        </el-table-column>

        <el-table-column label="发起方系统" min-width="84">
          <template #default="{ row }">
            <strong
              class="ellipsis-text"
              @mouseenter="showTruncatedTip($event, row.initiatorSystem)"
              @mousemove="moveHoverTip"
              @mouseleave="hideHoverTip"
              v-html="highlight(display(row.initiatorSystem))"
            ></strong>
          </template>
        </el-table-column>

        <el-table-column label="发起方区域" min-width="40">
          <template #default="{ row }">
            <span class="mono region-badge" v-html="highlight(row.visit_ip_region || row.visitIpRegion || '-')"></span>
          </template>
        </el-table-column>

        <el-table-column label="访问响应方 (目标IP/VIP)" min-width="90">
          <template #default="{ row }">
            <span
              class="mono copy-text"
              @mouseenter="showHoverTip($event, copyHint(row.responder, '访问响应方 IP'))"
              @mousemove="moveHoverTip($event)"
              @mouseleave="hideHoverTip"
              @click.stop="copyCell($event, row.responder)"
              v-html="highlight(display(row.responder))"
            ></span>
          </template>
        </el-table-column>

        <el-table-column label="响应方系统" min-width="84">
          <template #default="{ row }">
            <strong
              class="ellipsis-text"
              @mouseenter="showTruncatedTip($event, row.responderSystem)"
              @mousemove="moveHoverTip"
              @mouseleave="hideHoverTip"
              v-html="highlight(display(row.responderSystem))"
            ></strong>
          </template>
        </el-table-column>

        <el-table-column label="响应方区域" min-width="40">
          <template #default="{ row }">
            <span class="mono region-badge" v-html="highlight(row.response_ip_region || row.responseIpRegion || '-')"></span>
          </template>
        </el-table-column>

        <el-table-column label="端口 / 协议" min-width="70">
          <template #default="{ row }">
            <span
              class="mono port-text ellipsis-text"
              @mouseenter="showTruncatedTip($event, row.port)"
              @mousemove="moveHoverTip"
              @mouseleave="hideHoverTip"
              v-html="highlight(display(row.port))"
            ></span>
          </template>
        </el-table-column>

        <el-table-column label="用途描述" min-width="120">
          <template #default="{ row }">
            <span
              class="ellipsis-text"
              @mouseenter="showTruncatedTip($event, row.description)"
              @mousemove="moveHoverTip"
              @mouseleave="hideHoverTip"
              v-html="highlight(display(row.description))"
            ></span>
          </template>
        </el-table-column>

        <!-- 数据为空：展示统一空态图标 -->
        <template #empty>
          <ItsmEmptyState
            icon="table"
            title="暂无策略明细"
            description="当前筛选条件下没有可展示的策略记录"
          />
        </template>
      </el-table>
      </div>
    </div>

    <!-- 复制相关提示：悬停提示 / 已复制 / 失败，均跟随鼠标且与页面主题一致 -->
    <Teleport to="body">
      <div
        v-if="cursorTip.visible"
        ref="tipRef"
        class="cursor-tip"
        :class="[
          `is-${cursorTip.type}`,
          {
            'is-cell-top': cursorTip.placement === 'cell-top',
            'is-cell-bottom': cursorTip.placement === 'cell-bottom',
          },
        ]"
        :style="{ left: `${cursorTip.x}px`, top: `${cursorTip.y}px` }"
      >
        {{ cursorTip.text }}
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.policy-detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  /* 表格主题：与页面蓝紫主题（阿里云账单风）保持一致 */
  --el-table-header-bg-color: #f4f7ff;
  --el-table-header-text-color: #303133;
  --el-table-text-color: #606266;
  --el-table-border-color: #e7ecf5;
  --el-table-row-hover-bg-color: #f5f8ff;
  --el-table-current-row-bg-color: #f2f5ff;
  --el-table-bg-color: #ffffff;
  --el-table-tr-bg-color: #ffffff;
}

/* 顶部 Tab 与连线聚焦提示 */
.tabs-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 0 4px;
  border-bottom: 1px solid #f0f2f5;
  flex-shrink: 0;
}

.tabs {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
}

/* Tab 滑动下划线：与分段开关同款蓝紫渐变 + 平滑位移 */
.tab-ink {
  position: absolute;
  left: 0;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: linear-gradient(90deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 1px 4px rgba(91, 127, 255, 0.35);
  opacity: 0;
  pointer-events: none;
  will-change: transform, width;
  transition:
    transform 0.28s cubic-bezier(0.4, 0, 0.2, 1),
    width 0.28s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.15s ease;
}

.tab-ink.is-ready {
  opacity: 1;
}

.tabs-icon {
  margin-right: 4px;
}

.tab-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 12px 14px;
  /* 与拓扑图卡片标题（.graph-title-text）保持同一字号/字重/颜色 */
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  cursor: pointer;
  border-bottom: 2px solid transparent;
  transition: all 0.15s ease;
  white-space: nowrap;
  /* 标题文本与计数胶囊同行盒高度，保证两者垂直居中 */
  line-height: 18px;
}

.tab-label {
  display: inline-block;
  line-height: 18px;
}

.tab-item:hover {
  color: #5b7fff;
}

.tab-item.active {
  color: #5b7fff;
  font-weight: 600;
  /* 下划线改为独立的滑动条 .tab-ink，避免切换时突现 */
  border-bottom-color: transparent;
}

.tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 固定宽度：条数位数变化（1 位/2 位/3 位）时 Tab 宽度保持不变 */
  width: 30px;
  height: 16px;
  box-sizing: border-box;
  padding: 0;
  border-radius: 999px;
  background: #ebeef5;
  color: #606266;
  font-size: 11px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
}

.tab-item.active .tab-count {
  background: #f2f5ff;
  color: #5b7fff;
}

.tabs-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

/* 表格内搜索：与分页同行、水平居中（绝对定位不影响左右两侧布局） */
.table-search {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 2;
  width: 260px;
  max-width: 30%;
}

.table-search-input {
  width: 100%;
}

/* 与分页按钮（24px）同一视觉高度：输入框收窄至 28px；底色与筛选栏反查框一致的淡渐变 */
.table-search-input :deep(.el-input__wrapper) {
  height: 28px;
  border-radius: 7px;
  padding-left: 7px;
  border: none;
  background: linear-gradient(135deg, #eef4ff 0%, #f7f2ff 100%);
  box-shadow: inset 0 0 0 1px #dbe3fa !important;
}

.table-search-input :deep(.el-input__wrapper.is-focus) {
  background: linear-gradient(135deg, #e8f0ff 0%, #f3ebff 100%);
  box-shadow: 0 0 0 1px #5b7fff inset, 0 0 0 3px rgba(91, 127, 255, 0.12) !important;
}

.table-search-input :deep(.el-input__inner) {
  height: 28px;
  line-height: 28px;
  font-size: 12px;
  color: #303133;
}

.table-search-input :deep(.el-input__inner::placeholder) {
  /* 占位提示用更淡的灰，避免看着像已录入的内容 */
  color: #bcc3cf;
  font-weight: 400;
}

.table-search-input :deep(.el-input__icon) {
  width: 18px;
  font-size: 12px;
}

.table-search-icon {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: #5b7fff;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 表格区：表格占满剩余空间（分页已移至 Tab 标题行） */
.table-wrap {
  flex: 1;
  min-height: 0;
  margin-top: 8px;
  display: flex;
  flex-direction: column;
}

.table-scroll {
  flex: 1;
  min-height: 0;
}

.pagination-total {
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
}

.tabs-right :deep(.el-pagination.is-background .el-pager li),
.tabs-right :deep(.el-pagination.is-background .btn-prev),
.tabs-right :deep(.el-pagination.is-background .btn-next) {
  border-radius: 6px;
  /* 分页按钮与页面主题一致：浅蓝底 + 内描边（不改变按钮尺寸） */
  background: #f5f8ff;
  box-shadow: inset 0 0 0 1px #dfe7fb;
  color: #4a6ee0;
  font-size: 12px;
  font-weight: 500;
  transition: color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
}

/* 悬停：浅蓝加深（禁用态不参与，避免把旧样式“反投”出来） */
.tabs-right :deep(.el-pagination.is-background .el-pager li:not(.is-disabled):hover),
.tabs-right :deep(.el-pagination.is-background .btn-prev:not(:disabled):hover),
.tabs-right :deep(.el-pagination.is-background .btn-next:not(:disabled):hover) {
  color: #5b7fff;
  background: #eef3ff;
  box-shadow: inset 0 0 0 1px #b0c2ff;
}

/* 当前页：与导出/清除等主按钮同款蓝紫渐变 */
.tabs-right :deep(.el-pagination.is-background .el-pager li.is-active) {
  color: #ffffff;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.32);
}

/* 上/下页箭头：主题蓝，禁用时置灰 */
.tabs-right :deep(.el-pagination .btn-prev .el-icon),
.tabs-right :deep(.el-pagination .btn-next .el-icon) {
  color: #4a6ee0;
}

/* 禁用态（首/尾页箭头）：灰字 + 灰底 + 灰色内描边，覆盖基础蓝色样式 */
.tabs-right :deep(.el-pagination.is-background .btn-prev:disabled),
.tabs-right :deep(.el-pagination.is-background .btn-next:disabled),
.tabs-right :deep(.el-pagination.is-background .el-pager li.is-disabled) {
  color: #c0c4cc;
  background: #f5f7fa;
  box-shadow: inset 0 0 0 1px #ebeef5;
  cursor: not-allowed;
}

.tabs-right :deep(.el-pagination.is-background .btn-prev:disabled .el-icon),
.tabs-right :deep(.el-pagination.is-background .btn-next:disabled .el-icon) {
  color: #c0c4cc;
}

.tabs-right :deep(.el-pagination.is-small) {
  --el-pagination-button-width: 24px;
  --el-pagination-button-height: 24px;
}

.table-wrap :deep(.el-table) {
  font-size: 13px;
  border-radius: 10px;
  /* 让表格四角跟随页面卡片圆角，避免直角与外层卡片脱节 */
  overflow: hidden;
}

/* 单元格左右留白略收紧，把宽度让给内容，窄屏下更不容易换行/滚动 */
.table-wrap :deep(.el-table .cell) {
  padding: 0 8px;
}

/* 表头：浅蓝底 + 主题分隔线 */
.table-wrap :deep(.el-table th.el-table__cell) {
  background: #f4f7ff;
  color: #303133;
  font-weight: 600;
  font-size: 12px;
  border-bottom: 1px solid #e3e9f6;
}

/* 单元格内部竖分割线、外框：统一为蓝灰细线 */
.table-wrap :deep(.el-table td.el-table__cell),
.table-wrap :deep(.el-table th.el-table__cell) {
  border-right-color: #eef2f9;
}

.table-wrap :deep(.el-table.el-table--border) {
  border-color: #e7ecf5;
}

.table-wrap :deep(.el-table__inner-wrapper::before) {
  display: none;
}

.table-wrap :deep(.el-table__empty-block) {
  min-height: 180px;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

/* 工单号链接：主题蓝、悬停下划线；与复制文本样式区分 */
.ticket-link {
  color: #4a6ee0;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}

.ticket-link:hover {
  color: #3357d6;
  text-decoration: underline;
}

/* 可点击复制的单元格文本：与首页通讯录一致（悬停变色 + 点击即复制） */
.copy-text {
  cursor: pointer;
  transition: color 0.2s ease;
}

.copy-text:hover {
  color: #5b7fff;
}

/* 复制提示：与拓扑图应用卡片的悬停提示完全一致
   （蓝紫渐变底 + 白字 + 12px + 8px 圆角 + 淡蓝投影） */
.cursor-tip {
  position: fixed;
  z-index: 3000;
  max-width: 640px;
  padding: 6px 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
  white-space: normal;
  word-break: break-word;
  pointer-events: none;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
  box-shadow: 0 4px 14px rgba(91, 127, 255, 0.35);
  animation: cursorTipIn 0.12s ease-out;
}

/* 悬停与“已复制”完全同款；失败仍用红色以便一眼辨别异常 */
.cursor-tip.is-error {
  background: linear-gradient(135deg, #f87171 0%, #dc2626 100%);
  box-shadow: 0 4px 14px rgba(220, 38, 38, 0.32);
}

@keyframes cursorTipIn {
  from {
    opacity: 0;
    transform: translateY(-2px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* 单元格锚定提示：水平居中于单元格，并从单元格方向向上/向下展开 */
.cursor-tip.is-cell-top,
.cursor-tip.is-cell-bottom {
  /* 长文本气泡保证可读宽度，不与单元格错位太窄 */
  min-width: 200px;
}

.cursor-tip.is-cell-top {
  transform: translate(-50%, -100%);
  transform-origin: center bottom;
  animation: cellTipInTop 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

.cursor-tip.is-cell-bottom {
  transform: translate(-50%, 0);
  transform-origin: center top;
  animation: cellTipInBottom 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

/* 气泡尖角：纯三角，与气泡同色系，视觉上连成一体 */
.cursor-tip.is-cell-top::after,
.cursor-tip.is-cell-bottom::after {
  content: '';
  position: absolute;
  left: 50%;
  width: 0;
  height: 0;
  transform: translateX(-50%);
  border-left: 9px solid transparent;
  border-right: 9px solid transparent;
  pointer-events: none;
}

.cursor-tip.is-cell-top::after {
  /* 上移 1px 与气泡重叠，避免抗锯齿缝隙 */
  bottom: -7px;
  border-top: 8px solid #6d5fae;
}

.cursor-tip.is-cell-bottom::after {
  top: -7px;
  border-bottom: 8px solid #5f7cf5;
}

@keyframes cellTipInTop {
  from {
    opacity: 0;
    transform: translate(-50%, calc(-100% + 6px)) scale(0.85);
  }
  to {
    opacity: 1;
    transform: translate(-50%, -100%) scale(1);
  }
}

@keyframes cellTipInBottom {
  from {
    opacity: 0;
    transform: translate(-50%, -6px) scale(0.85);
  }
  to {
    opacity: 1;
    transform: translate(-50%, 0) scale(1);
  }
}

.port-text {
  color: #0369a1;
  font-weight: 600;
}

/* 长文本列：单行省略，配合悬停提示展示全文 */
.ellipsis-text {
  display: block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.env-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  /* 跨环境：徽标 + 流向保持单行，过长路线用省略号，避免换行把行高抬高 */
  flex-wrap: nowrap;
  gap: 4px;
  min-width: 0;
}

.env-badge {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

/* IP 所在网络区域（两个字母 + 两位数字，如 hf01）：等宽小胶囊，弱化处理避免抢主列 */
.region-badge {
  display: inline-block;
  padding: 1px 4px;
  border-radius: 4px;
  background: #f2f5fb;
  border: 1px solid #e2e8f4;
  color: #5b6b85;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  letter-spacing: 0.3px;
  white-space: nowrap;
}

.env-prod {
  background: #ecfdf5;
  color: #059669;
  border: 1px solid #a7f3d0;
}

.env-pre {
  background: #eff6ff;
  color: #2563eb;
  border: 1px solid #bfdbfe;
}

.env-uat {
  background: #fdf2f8;
  color: #be185d;
  border: 1px solid #fbcfe8;
}

.env-sit {
  background: #fffbeb;
  color: #d97706;
  border: 1px solid #fde68a;
}

.env-zb {
  background: #ecfeff;
  color: #0e7490;
  border: 1px solid #a5f3fc;
}

.env-dev {
  background: #f5f3ff;
  color: #6d28d9;
  border: 1px solid #ddd6fe;
}

.env-other {
  background: #f4f5f7;
  color: #606266;
  border: 1px solid #e0e3e8;
}

.type-badge {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.type-app {
  background: #f2f5ff;
  color: #5b7fff;
}

.type-fixed {
  background: #fffbeb;
  color: #b45309;
}

.type-custom {
  background: #f5f3ff;
  color: #6d28d9;
}

/* 跨环境标签：所属环境列内直接展示流向，浅红底 + 红字预警 */
.alert-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  background: #fef2f2;
  color: #dc2626;
  border: 1px solid #fecaca;
  white-space: nowrap;
}

/* 跨环境流向：与“跨环境”徽标同一行，过长时省略 */
.alert-route {
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  color: #dc2626;
  white-space: nowrap;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 跨环境异常行：整行浅红底色预警 */
.table-wrap :deep(.itsm-row-cross > td) {
  background: #fff5f5 !important;
}

.table-wrap :deep(.itsm-row-cross:hover > td) {
  background: #fee2e2 !important;
}

/* 关键字命中高亮：仅加背景色，不额外增加内边距，避免命中字符与左右字符之间出现空隙/跳动 */
.table-wrap :deep(.highlight-text) {
  background: #fef08a;
  padding: 0;
  border-radius: 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

/* 表格内搜索命中：红色高亮（与反查关键词的黄色区分，且不改变字符间距） */
.table-wrap :deep(.search-text) {
  background: #fecaca;
  color: #b91c1c;
  font-weight: 600;
  padding: 0;
  border-radius: 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
</style>
