<script setup>
/**
 * @author： 魏阳阳
 * @desc：ITSM 网络拓扑 - 页面内操作指南抽屉（与页面功能同步的操作说明）
 * @date： 2026-11-25
 */
import { computed, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const visible = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})

// ===== 抽屉高度与页面内容区对齐（去掉顶部 header 后的高度） =====
// 注意：不能直接改 .el-drawer / .el-overlay 的内联样式 ——
// Element Plus 每次重渲染都会重写这两个元素的 style，内联值会被抹掉；
// 因此把尺寸写成 :root 上的 CSS 变量，由样式表的 !important 规则消费，可抗重渲染。
function syncPanelGeometry() {
  const host = document.querySelector('.itsm-topology-page')
  // 取页面所在的 el-main：即去掉顶部 header 后的内容区（含 16px 内边距）
  const area = host?.closest('.el-main') || host
  const rect = area ? area.getBoundingClientRect() : { top: 0, height: window.innerHeight }
  const top = Math.max(0, Math.round(rect.top))
  const height = Math.max(240, Math.round(rect.height))
  const root = document.documentElement
  root.style.setProperty('--itsm-guide-top', `${top}px`)
  root.style.setProperty('--itsm-guide-height', `${height}px`)
}

// 关闭后清掉变量，避免影响其他页面（仅本组件类名消费）
function clearPanelGeometry() {
  const root = document.documentElement
  root.style.removeProperty('--itsm-guide-top')
  root.style.removeProperty('--itsm-guide-height')
}

function handleResize() {
  syncPanelGeometry()
}

// 进入页面时就先算好尺寸：避免首次打开时先按 100% 视口高度渲染再跳到实际高度
onMounted(() => {
  syncPanelGeometry()
  window.addEventListener('resize', handleResize)
})

watch(visible, async (open) => {
  if (!open) return
  // 同步先算一次（flush: 'pre'，在浏览器重绘前生效），保证抽屉首帧就是目标高度
  syncPanelGeometry()
  await nextTick()
  syncPanelGeometry()
  // 打开动画与浏览器布局安定后再校准一次，避免首帧量到旧高度
  setTimeout(syncPanelGeometry, 60)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  document.removeEventListener('copy', blockCopy, true)
  document.removeEventListener('cut', blockCopy, true)
  clearPanelGeometry()
})

// ===== 指南内容禁止复制：不仅禁选中，快捷键 / 右键复制也拦下 =====
function blockCopy(event) {
  const target = event.target
  if (target instanceof Element && target.closest('.itsm-guide-drawer')) {
    event.preventDefault()
  }
}

watch(visible, (open) => {
  if (open) {
    document.addEventListener('copy', blockCopy, true)
    document.addEventListener('cut', blockCopy, true)
    return
  }
  document.removeEventListener('copy', blockCopy, true)
  document.removeEventListener('cut', blockCopy, true)
})
</script>

<template>
  <el-drawer
    v-model="visible"
    size="560px"
    :with-header="false"
    append-to-body
    :modal-class="'itsm-guide-mask'"
    class="itsm-guide-drawer"
  >
    <div class="guide-header">
      <span class="guide-icon">
        <!-- 与页头入口同源的彩色指南图标：放大书籍图形，避免在小徽标里显得空洞 -->
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#fff" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round">
          <g transform="translate(12 12) scale(1.5) translate(-12 -12)">
            <path d="M5.8 7.2c2-.8 4-.4 5.4.8 1.4-1.2 3.4-1.6 5.4-.8v9.2c-2-.8-4-.4-5.4.8-1.4-1.2-3.4-1.6-5.4-.8z" />
            <path d="M11.2 8v9.2" />
          </g>
        </svg>
      </span>
      <div class="guide-heading">
        <span class="guide-title">网络拓扑操作指南</span>
        <span class="guide-sub">筛选 · 聚焦 · 复制 · 导出，3 分钟上手</span>
      </div>
      <button type="button" class="guide-close" aria-label="关闭指南" @click="visible = false">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>

    <el-scrollbar class="guide-body">
      <div class="guide-content">
        <!-- 1. 快速上手 -->
        <section class="guide-section">
          <div class="section-head">
            <span class="section-no">1</span>
            <span class="section-title">快速上手</span>
          </div>
          <ol class="step-list">
            <li>在筛选栏选择<strong>业务系统</strong>（可输入关键字搜索），拓扑与明细整体切换；</li>
            <li>用<strong>所属环境</strong>、<strong>访问方向</strong>收窄范围，点选即生效，无需等待加载；</li>
            <li>点击连线或卡片<span class="em">右上角条数角标</span>聚焦路线（可多选，再点取消）；</li>
            <li>在下方明细表核对策略，需要交付时点<strong>导出 CSV / Excel</strong>。</li>
          </ol>
        </section>

        <!-- 2. 筛选栏 -->
        <section class="guide-section">
          <div class="section-head">
            <span class="section-no">2</span>
            <span class="section-title">筛选栏</span>
          </div>
          <ul class="desc-list">
            <li><strong>业务系统</strong>：当前中心系统。下拉展开会刷新最新系统清单；切换时顶部出现进度光条，走满即切到新数据，旧数据不会先清空。</li>
            <li><strong>所属环境</strong>：全部 / 生产 / 预发 / 灾备 / 集成测试(SIT) / 开发测试 / 用户测试(UAT) / 其他。所属、发起方、响应方<strong>任一端命中即保留</strong>，跨环境违规策略不会被筛掉。</li>
            <li><strong>访问方向</strong>：<span class="em">仅入向(调用我)</span>＝别人访问当前系统；<span class="em">仅出向(我调用)</span>＝当前系统访问别人。</li>
            <li><strong>折叠公共基础系统</strong>：隐藏监控、日志、注册中心等对端，减少噪声；当前中心系统不会被折叠。</li>
            <li><strong>反查</strong>：匹配工单号 / IP / 端口 / 系统 / 环境 / 用途描述，<span class="tag-yellow">黄色高亮</span>并<strong>过滤</strong>行。</li>
          </ul>
        </section>

        <!-- 3. 拓扑图 -->
        <section class="guide-section">
          <div class="section-head">
            <span class="section-no">3</span>
            <span class="section-title">拓扑图</span>
          </div>
          <ul class="desc-list">
            <li><strong>三列结构</strong>：左＝入向上游，中＝当前系统，右＝出向下游；卡片角标即该路线策略条数。</li>
            <li><strong>线型</strong>：蓝紫实线＝应用系统间访问；青色虚线＝终端聚合访问；红色虚线＝跨环境违规/异常。</li>
            <li><strong>聚焦路线</strong>：点连线、点角标、点终端聚合节点都可聚焦，支持多选，再次点击取消。</li>
            <li><strong>已选路线面板</strong>（图顶部）：按 <span class="em">上游 → 所选系统 → 下游</span> 逐条展示（内部互访为自环，显示为「系统 ⟲ 系统 · 内部互访」）；右侧「清除全部」可一键清空，取消单条路线请再次点击图中对应连线或角标。</li>
            <li><strong>节点下钻</strong>：点左右系统卡片切换中心系统；点中央卡片清除全部路线。</li>
            <li><strong>缩放</strong>：图右侧竖排控件用 ＋ / － 按 10% 步进，范围 50~120；中间比例值可直接录入（回车或失焦生效，超出范围自动收敛到边界）；调整比例后自动把中心系统保持在可视区中心，环形箭头图标回到默认 80%，准星图标可随时手动重新居中。</li>
            <li><strong>高度拖拽</strong>：拓扑图与明细表之间的分隔条可上下拖动重新分配高度（两者最小 200px，默认比例 2:1），拖拽时缩放自动在 50%~80% 间适配高度。</li>
          </ul>
        </section>

        <!-- 4. 明细表 -->
        <section class="guide-section">
          <div class="section-head">
            <span class="section-no">4</span>
            <span class="section-title">访问类型明细表</span>
          </div>
          <ul class="desc-list">
            <li><strong>三个页签</strong>：应用系统间 / 固定终端 / 自定义终端，右侧数字为当前条件下的条数。</li>
            <li><strong>表格内搜索</strong>（页签行中间）：只做<span class="tag-red">红色高亮</span>，<strong>不过滤行</strong>；与反查的黄色高亮互补。</li>
            <li><strong>点击复制</strong>：访问发起方、访问响应方两列文字可点击复制，提示跟随鼠标显示「已复制」；<strong>工单号</strong>改为点击在新标签页打开 ITSM 工单（无链接时退化为点击复制）。</li>
            <li><strong>跨环境预警</strong>：跨环境策略整行浅红底，「所属环境」列显示「跨环境」徽标 + A→B 流向。</li>
            <li><strong>分页</strong>：每页 50 条，序号跨页连续；筛选或聚焦变化后自动回到第 1 页。</li>
          </ul>
        </section>

        <!-- 5. 视图与导出 -->
        <section class="guide-section">
          <div class="section-head">
            <span class="section-no">5</span>
            <span class="section-title">视图与导出</span>
          </div>
          <ul class="desc-list">
            <li><strong>视图类型</strong>：全部 / 仅拓扑图 / 仅明细表，切换为平滑推拉动画；仅明细表时表格搜索框才出现。</li>
            <li><strong>顶部区域</strong>：页头与筛选栏默认收起，鼠标移到页面顶部把手上即可展开（浮层悬浮在拓扑图上方，不挤压图高；0.26s 高度过渡）。</li>
            <li><strong>重置视图</strong>：恢复默认系统、全部环境与方向、不折叠、清空反查与已选路线，<strong>并重新请求接口刷新当前系统数据</strong>；同时将高度比例与缩放恢复为默认 2:1 / 80%。</li>
            <li><strong>导出</strong>：范围＝当前筛选 + 当前页签 + 已选路线，文件名为「网络访问策略_系统_环境_用途_csv/xlsx」，与表格内容一致。</li>
          </ul>
        </section>

        <!-- 6. 常见问题 -->
        <section class="guide-section">
          <div class="section-head">
            <span class="section-no">6</span>
            <span class="section-title">常见问题</span>
          </div>

          <details class="faq-item">
            <summary>切换环境/方向为什么没有加载圈？</summary>
            <p>环境、方向、折叠、关键字均在浏览器本地过滤，点选即生效；切换业务系统或点「重置视图」时会重新请求数据。</p>
          </details>

          <details class="faq-item">
            <summary>卡片角标条数和「共 N 条」为什么不一样？</summary>
            <p>角标是该条路线的策略条数；「共 N 条」是当前页签（可再叠加已选路线）的总条数。</p>
          </details>

          <details class="faq-item">
            <summary>表格里搜索了，为什么行数没变？</summary>
            <p>表格内搜索只做红色高亮，不过滤数据；需要过滤请用筛选栏的「反查」。</p>
          </details>

          <details class="faq-item">
            <summary>导出的行数比表格总数少？</summary>
            <p>导出只取「当前筛选 + 当前页签 + 已选路线」；要全量请先切到全部环境/方向并清空聚焦。</p>
          </details>

          <details class="faq-item">
            <summary>点击复制提示「复制失败」？</summary>
            <p>浏览器在非 HTTPS 环境下可能限制剪贴板，页面已做兼容降级；仍失败时可手动选中文本复制。</p>
          </details>
        </section>

        <div class="guide-foot">
          指南与页面功能同步维护；如需完整说明（含接口口径），请查阅《ITSM 网络拓扑页面操作指南》。
        </div>
      </div>
    </el-scrollbar>
  </el-drawer>
</template>

<style scoped>
/* 顶部标题区：与页面头部同款蓝紫渐变徽标 */
.guide-header {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  padding: 16px 20px;
  background: #fff;
  border-bottom: 1px solid #eef1f8;
}

.guide-icon {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: linear-gradient(135deg, #5b7fff 0%, #8b5cf6 55%, #c084fc 100%);
  box-shadow: 0 4px 12px rgba(124, 92, 246, 0.32);
}

.guide-heading {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.guide-title {
  font-size: 15px;
  font-weight: 700;
  color: #303133;
  line-height: 1.4;
}

.guide-sub {
  font-size: 12px;
  color: #909399;
}

.guide-close {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 7px;
  background: #f2f5fb;
  color: #606266;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}

.guide-close:hover {
  background: #e8eeff;
  color: #5b7fff;
}

.guide-body {
  flex: 1;
  min-height: 0;
}

.guide-content {
  padding: 16px 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* 每块说明：白底卡片 + 淡蓝描边 */
.guide-section {
  background: #fff;
  border: 1px solid #e7ecf8;
  border-radius: 10px;
  padding: 14px 16px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}

.section-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.section-no {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.32);
}

.section-title {
  font-size: 13px;
  font-weight: 700;
  color: #303133;
}

.step-list,
.desc-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.desc-list {
  list-style: none;
  padding-left: 0;
}

.desc-list li {
  position: relative;
  padding-left: 12px;
  font-size: 12.5px;
  line-height: 1.75;
  color: #606266;
}

.desc-list li::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #a8bcff;
}

.step-list li {
  font-size: 12.5px;
  line-height: 1.75;
  color: #606266;
}

.desc-list strong,
.step-list strong {
  color: #303133;
  font-weight: 600;
}

.em {
  color: #4a6ee0;
  font-weight: 600;
}

.tag-yellow {
  padding: 0 4px;
  border-radius: 3px;
  background: #fef08a;
  color: #92400e;
  font-size: 12px;
}

.tag-red {
  padding: 0 4px;
  border-radius: 3px;
  background: #fecaca;
  color: #b91c1c;
  font-size: 12px;
}

/* FAQ：原生 details，轻量折叠 */
.faq-item {
  border-top: 1px dashed #eef1f8;
  padding: 8px 0;
}

.faq-item:first-of-type {
  border-top: none;
  padding-top: 0;
}

.faq-item summary {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 18px;
  color: #303133;
  cursor: pointer;
  list-style: none;
}

.faq-item summary::-webkit-details-marker {
  display: none;
}

/* 展开符号：参与 flex 行布局，与文本自然垂直居中 */
.faq-item summary::before {
  content: '+';
  flex: 0 0 auto;
  width: 12px;
  font-size: 13px;
  line-height: 18px;
  text-align: center;
  font-weight: 700;
  color: #5b7fff;
}

.faq-item[open] summary::before {
  content: '−';
}

.faq-item p {
  margin: 6px 0 2px 18px;
  font-size: 12px;
  line-height: 1.7;
  color: #606266;
}

.guide-foot {
  font-size: 11.5px;
  line-height: 1.7;
  color: #a8abb2;
  padding: 0 4px;
}
</style>

<!-- el-drawer 内部结构属于 Element Plus 模板，scoped 无法命中，这里用唯一类名限定作用域 -->
<style>
/* 抽屉面板：高度/位置由 :root 上的 CSS 变量提供，抗 Element Plus 重渲染 */
.itsm-guide-drawer.el-drawer {
  top: 0 !important;
  bottom: auto !important;
  height: var(--itsm-guide-height, calc(100vh - 40px)) !important;
  border-radius: 12px 0 0 12px;
  overflow: hidden;
}

/* el-drawer__body 默认 overflow: auto，会多出一条原生滚动条；滚动统一交给内部 el-scrollbar */
.itsm-guide-drawer .el-drawer__body {
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #f7f9ff;
  /* 指南内容禁止选中/复制（快捷键由组件内 copy/cut 事件拦下） */
  user-select: none;
  -webkit-user-select: none;
}

/* 遮罩：只覆盖 header 以下的内容区（含内边距），不遮挡顶部导航 */
.itsm-guide-mask {
  top: var(--itsm-guide-top, 40px) !important;
  bottom: auto !important;
  height: var(--itsm-guide-height, calc(100vh - 40px)) !important;
  border-radius: 12px;
}

/* 抽屉内滚动条：与页面按钮一致的主题蓝紫渐变，宽度收细避免遮挡内容 */
.itsm-guide-drawer .el-scrollbar__bar.is-vertical {
  width: 5px;
  right: 3px;
}

.itsm-guide-drawer .el-scrollbar__bar.is-vertical > div {
  opacity: 0.55;
  background: linear-gradient(180deg, #5b7fff 0%, #764ba2 100%);
  border-radius: 3px;
  transition: opacity 0.2s ease;
}

.itsm-guide-drawer .el-scrollbar__bar.is-vertical > div:hover {
  opacity: 0.9;
}
</style>
