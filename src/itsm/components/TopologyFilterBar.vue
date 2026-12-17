<script setup>
/**
 * @author： 魏阳阳
 * @desc：ITSM 网络访问关系拓扑 - 全局筛选控制栏
 * @date： 2026-11-23
 */
import { nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import { ENV_OPTIONS } from '../constants.js'

const props = defineProps({
  modelValue: { type: Object, required: true },
  systems: { type: Array, default: () => [] },
})
const emit = defineEmits(['change', 'systems-open'])

// 访问方向：页面级交互选项（非业务数据）
const directionOptions = [
  { value: 'all', label: '全部' },
  { value: 'in', label: '仅入向(调用我)' },
  { value: 'out', label: '仅出向(我调用)' },
]

// 关键字输入：本地即时回显 + 防抖下发（避免每次按键都请求后端）
const keyword = ref(props.modelValue.keyword || '')
let keywordTimer = null
watch(
  () => props.modelValue.keyword,
  (val) => {
    const next = val || ''
    if (next !== keyword.value) keyword.value = next
  }
)
const handleKeywordInput = (value) => {
  keyword.value = value
  clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    patch({ keyword: value.trim() })
  }, 260)
}
onUnmounted(() => clearTimeout(keywordTimer))

// 合并字段并通知父级触发查询
function patch(partial) {
  emit('change', { ...props.modelValue, ...partial })
}

// ===== 业务系统下拉：选中后立即失焦，不再保持可输入/光标闪烁 =====
const systemSelectRef = ref(null)

function blurSystemSelect() {
  // 等本次选择/关闭的 DOM 更新完成后再失焦，避免被 EP 内部的 focus 逻辑覆盖
  nextTick(() => systemSelectRef.value?.blur?.())
}

function handleSystemChange(value) {
  patch({ system: value })
  blurSystemSelect()
}

function handleSystemsVisible(visible) {
  emit('systems-open', visible)
  // 展开下拉时隐藏全名提示，避免与下拉面板重叠
  if (visible) hideSystemTip()
  if (!visible) blurSystemSelect()
}

// ===== 已选业务系统长名称：悬停显示全名 =====
// 输入框宽 220px，超过 12 个字符的名称基本会被省略号截断，此时悬停提示全称
const systemTip = ref({ visible: false, text: '', left: 0, top: 0 })

function systemTipPosition(event) {
  return {
    left: Math.min(event.clientX + 12, window.innerWidth - 320),
    top: event.clientY + 16,
  }
}

function handleSystemHover(event) {
  const text = props.modelValue.system || ''
  if (text.length <= 12) return
  systemTip.value = { visible: true, text, ...systemTipPosition(event) }
}

function moveSystemTip(event) {
  if (!systemTip.value.visible) return
  systemTip.value = { ...systemTip.value, ...systemTipPosition(event) }
}

function hideSystemTip() {
  if (!systemTip.value.visible) return
  systemTip.value = { ...systemTip.value, visible: false }
}

// ===== 分段开关：滑动选中块（环境 / 访问方向共用） =====
const envGroupRef = ref(null)
const dirGroupRef = ref(null)
const envThumb = ref({ left: 0, width: 0 })
const dirThumb = ref({ left: 0, width: 0 })

// 根据当前选中按钮的实际位置/宽度计算滑块几何
function measureThumb(group, activeValue, options) {
  if (!group) return { left: 0, width: 0 }
  const buttons = group.querySelectorAll('.seg-btn')
  const index = options.findIndex((item) => item.value === activeValue)
  const button = buttons[index >= 0 ? index : 0]
  if (!button) return { left: 0, width: 0 }
  return { left: button.offsetLeft, width: button.offsetWidth }
}

function syncThumbs() {
  envThumb.value = measureThumb(envGroupRef.value, props.modelValue.env, ENV_OPTIONS)
  dirThumb.value = measureThumb(dirGroupRef.value, props.modelValue.direction, directionOptions)
}

watch(
  () => [props.modelValue.env, props.modelValue.direction],
  () => syncThumbs(),
  { flush: 'post' }
)

let segmentedObserver = null
onMounted(() => {
  syncThumbs()
  if (typeof ResizeObserver !== 'undefined') {
    segmentedObserver = new ResizeObserver(syncThumbs)
    if (envGroupRef.value) segmentedObserver.observe(envGroupRef.value)
    if (dirGroupRef.value) segmentedObserver.observe(dirGroupRef.value)
  }
  window.addEventListener('resize', syncThumbs)
})
onBeforeUnmount(() => {
  if (segmentedObserver) segmentedObserver.disconnect()
  window.removeEventListener('resize', syncThumbs)
})
</script>

<template>
  <div class="itsm-filter-bar">
    <div class="filter-group">
      <span class="filter-label">业务系统</span>
      <el-select
        ref="systemSelectRef"
        :model-value="modelValue.system"
        filterable
        placeholder="搜索并选择业务系统"
        class="system-select"
        popper-class="itsm-system-dropdown"
        no-data-text="未找到匹配的业务系统"
        @visible-change="handleSystemsVisible"
        @update:model-value="handleSystemChange"
        @mouseenter="handleSystemHover"
        @mousemove="moveSystemTip"
        @mouseleave="hideSystemTip"
      >
        <el-option v-for="item in systems" :key="item.name" :label="item.name" :value="item.name">
          <div class="system-option">
            <span class="option-name">{{ item.name }}</span>
            <span class="option-code">{{ item.code }}</span>
            <span v-if="item.isCommon" class="option-common">公共基础</span>
          </div>
        </el-option>
      </el-select>

      <span class="filter-divider" aria-hidden="true"></span>

      <span class="filter-label">所属环境</span>
      <div ref="envGroupRef" class="segmented">
        <span
          class="seg-thumb"
          :class="{ 'is-ready': envThumb.width > 0 }"
          :style="{ transform: `translateX(${envThumb.left}px)`, width: `${envThumb.width}px` }"
        ></span>
        <button
          v-for="item in ENV_OPTIONS"
          :key="item.value"
          type="button"
          class="seg-btn"
          :class="{ active: modelValue.env === item.value }"
          @click="patch({ env: item.value })"
        >
          {{ item.label }}
        </button>
      </div>

      <span class="filter-divider" aria-hidden="true"></span>

      <span class="filter-label">访问方向</span>
      <div ref="dirGroupRef" class="segmented">
        <span
          class="seg-thumb"
          :class="{ 'is-ready': dirThumb.width > 0 }"
          :style="{ transform: `translateX(${dirThumb.left}px)`, width: `${dirThumb.width}px` }"
        ></span>
        <button
          v-for="item in directionOptions"
          :key="item.value"
          type="button"
          class="seg-btn"
          :class="{ active: modelValue.direction === item.value }"
          @click="patch({ direction: item.value })"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="filter-group">
      <label class="checkbox-wrap" title="隐藏监控平台、日志中心等所有系统都会连接的公共基础组件">
        <el-checkbox
          :model-value="modelValue.hideCommon"
          @update:model-value="patch({ hideCommon: $event })"
        >
          折叠公共基础系统
        </el-checkbox>
      </label>

      <span class="filter-divider" aria-hidden="true"></span>

      <el-input
        :model-value="keyword"
        class="keyword-input"
        placeholder="反查 IP / 端口 / 工单号 / 描述"
        clearable
        @update:model-value="handleKeywordInput"
      >
        <template #prefix>
          <!-- 现代风搜索图标：渐变镜片 + 圆头手柄 -->
          <svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true">
            <defs>
              <linearGradient id="itsm-search-grad" x1="0" y1="0" x2="1" y2="1">
                <stop stop-color="#bccdff" />
                <stop offset="1" stop-color="#e2d7ff" />
              </linearGradient>
            </defs>
            <circle cx="10.4" cy="10.4" r="6.9" fill="url(#itsm-search-grad)" stroke="#5b7fff" stroke-width="1.9" />
            <path d="M15.6 15.6 20 20" fill="none" stroke="#5b7fff" stroke-width="2.3" stroke-linecap="round" />
          </svg>
        </template>
      </el-input>
    </div>

    <!-- 业务系统长名提示：跟随鼠标，与页面主题提示一致 -->
    <Teleport to="body">
      <div
        v-if="systemTip.visible"
        class="system-hover-tip"
        :style="{ left: `${systemTip.left}px`, top: `${systemTip.top}px` }"
      >{{ systemTip.text }}</div>
    </Teleport>
  </div>
</template>

<style scoped>
.itsm-filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 20px;
  padding: 12px 18px;
  background: #fff;
  border-radius: 12px;
  border: 1px solid #e4e7ed;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
  flex-shrink: 0;
}

.filter-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}

.filter-label {
  font-size: 13px;
  font-weight: 600;
  color: #606266;
  white-space: nowrap;
}

/* 分组分隔竖线：与页头操作区的分隔线完全一致（2px × 20px、1px 圆角）
   颜色不用过淡的灰：淡色下浏览器抗锯齿的半透明像素几乎不可见，
   位置落在小数像素上的线就会看起来更细 */
.filter-divider {
  width: 2px;
  height: 20px;
  margin: 0 3px;
  flex-shrink: 0;
  border-radius: 1px;
  background: #dde2ec;
}

.system-select {
  width: 220px;
}

.system-select :deep(.el-select__wrapper) {
  min-height: 32px;
  height: 32px;
  border-radius: 8px;
  box-shadow: 0 0 0 1px #dcdfe6 inset !important;
  /* 与分段开关按钮同一套字体：12px / 500 / #606266 */
  font-size: 12px;
  font-weight: 500;
  color: #606266;
}

/* 已选值也用同样字重，避免与选项内文字跳变 */
.system-select :deep(.el-select__selected-item),
.system-select :deep(.el-select__placeholder) {
  font-size: 12px;
  font-weight: 500;
  color: #606266;
}

/* 未选择时的占位提示保持清淡 */
.system-select :deep(.el-select__placeholder.is-transparent) {
  color: #a3a9b8;
  font-weight: 400;
}

.system-select :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px #5b7fff inset, 0 0 0 3px rgba(91, 127, 255, 0.12) !important;
}

.system-option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.option-name {
  /* 与所属环境 / 访问方向按钮一致：12px、500 字重 */
  font-size: 12px;
  font-weight: 500;
  color: #303133;
  white-space: nowrap;
}

.option-code {
  /* 系统简称/编码：用标签展示，中性灰蓝底，不抢主色 */
  font-size: 10px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 4px;
  background: #eef2f9;
  color: #5b6b8c;
  border: 1px solid #dde5f1;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: nowrap;
}

.option-common {
  font-size: 10px;
  color: #606266;
  background: #f5f7fa;
  border: 1px solid #e4e7ed;
  border-radius: 4px;
  padding: 0 5px;
  line-height: 16px;
  white-space: nowrap;
}

.segmented {
  position: relative;
  display: inline-flex;
  align-items: center;
  /* 固定 32px，与下拉/输入框等高：两组等高，三条分隔线才落在同一水平线 */
  height: 32px;
  box-sizing: border-box;
  padding: 3px;
  border-radius: 8px;
  background: #e9edf3;
  border: 1px solid #d9dee7;
  box-shadow: inset 0 1px 3px rgba(15, 23, 42, 0.1);
}

/* 滑动选中块：凸起的拔件，未选中按钮为凹槽 */
.seg-thumb {
  position: absolute;
  left: 0;
  /* 与 24px 按钮完全重叠：4px = 1px 边框 + 3px 内边距 */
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

.seg-thumb.is-ready {
  opacity: 1;
}

.seg-btn {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 与滑块等高的 24px，文字自然居中；不再用 padding 撑高，避免算出 24.4px 的小数高度 */
  height: 24px;
  border: none;
  background: transparent;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
  color: #606266;
  border-radius: 6px;
  cursor: pointer;
  transition: color 0.2s ease, box-shadow 0.2s ease;
  white-space: nowrap;
  box-shadow:
    inset 0 1px 2px rgba(15, 23, 42, 0.08),
    inset 0 -1px 0 rgba(255, 255, 255, 0.6);
}

.seg-btn:hover:not(:disabled) {
  color: #303133;
}

.seg-btn.active {
  background: transparent;
  color: #ffffff;
  font-weight: 600;
  box-shadow: none;
}

.seg-btn.active:hover {
  color: #ffffff;
}

.seg-btn:disabled {
  cursor: not-allowed;
  opacity: 0.65;
}

.checkbox-wrap {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}

.checkbox-wrap :deep(.el-checkbox) {
  /* Element Plus 给 checkbox 默认 margin-right: 30px，会把竖线推得很远，与左侧两条分隔线对不上 */
  margin-right: 0;
  /* 高度与左侧下拉/分段控件（32px）对齐，否则整组偏高 1~2px，竖线看着比另两条低 */
  height: 32px;
}

.checkbox-wrap :deep(.el-checkbox__label) {
  font-size: 13px;
  color: #606266;
}

.keyword-input {
  width: 240px;
}

.keyword-input :deep(.el-input__wrapper) {
  /* 与业务系统下拉（32px）等高：两组高度一致，三条分隔线才在同一条水平线上 */
  height: 32px;
  border-radius: 8px;
  padding-left: 8px;
  border: none;
  /* 淡蓝色渐变底（无星点）：与页面卡片、按钮同一色系，但更淡 */
  background: linear-gradient(135deg, #eef4ff 0%, #f7f2ff 100%);
  box-shadow: inset 0 0 0 1px #dbe3fa !important;
}

.keyword-input :deep(.el-input__wrapper.is-focus) {
  background: linear-gradient(135deg, #e8f0ff 0%, #f3ebff 100%);
  box-shadow: 0 0 0 1px #5b7fff inset, 0 0 0 3px rgba(91, 127, 255, 0.12) !important;
}

.keyword-input :deep(.el-input__inner) {
  height: 32px;
  line-height: 32px;
  font-size: 13px;
  color: #303133;
}

.keyword-input :deep(.el-input__inner::placeholder) {
  /* 占位提示用更淡的灰，避免看着像已录入的内容 */
  color: #bcc3cf;
  font-weight: 400;
}

.keyword-input :deep(.el-input__clear),
.keyword-input :deep(.el-input__suffix .el-input__icon) {
  color: #9099ad;
}

.keyword-input :deep(.el-input__clear:hover) {
  color: #5b7fff;
}

/* 业务系统长名称悬停提示：与页面卡片的主题提示同款 */
.system-hover-tip {
  position: fixed;
  z-index: 3000;
  max-width: 420px;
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

/* 搜索图标：主题蓝 */
.search-icon {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: #5b7fff;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>

<!-- 业务系统下拉挂到 body，scoped 命中不到：用唯一 popper 类名限定作用域 -->
<style>
/* 下拉面板宽度按最宽选项自适应（最长系统名 16 个汉字），避免选项被 220px 输入框宽度截断 */
.itsm-system-dropdown .el-select-dropdown {
  width: max-content !important;
  min-width: 220px;
  max-width: 520px;
}

.itsm-system-dropdown .el-select-dropdown__list {
  width: max-content;
  min-width: 100%;
}

.itsm-system-dropdown .el-select-dropdown__item {
  /* 选项内容完整展示，不省略 */
  overflow: visible;
  text-overflow: clip;
}

.itsm-system-dropdown .el-select-dropdown__item .system-option {
  min-width: max-content;
}

/* 悬停项：与导出按钮同款的蓝紫渐变底 + 白字 */
.itsm-system-dropdown .el-select-dropdown__item.is-hovering,
.itsm-system-dropdown .el-select-dropdown__item.is-selected.is-hovering {
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
}

/* 渐变底上的文字/编码/公共基础标签也要反白，否则看不清 */
.itsm-system-dropdown .el-select-dropdown__item.is-hovering .option-name,
.itsm-system-dropdown .el-select-dropdown__item.is-hovering .option-code {
  color: #ffffff;
}

.itsm-system-dropdown .el-select-dropdown__item.is-hovering .option-common,
.itsm-system-dropdown .el-select-dropdown__item.is-hovering .option-code {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.18);
  border-color: rgba(255, 255, 255, 0.55);
}

/* 已选项（未悬停）：主题蓝字 */
.itsm-system-dropdown .el-select-dropdown__item.is-selected {
  color: #4a6ee0;
}

/* 已选项的对勾在渐变底上反白 */
.itsm-system-dropdown .el-select-dropdown__item.is-selected.is-hovering::after {
  background-color: #ffffff;
}
</style>
