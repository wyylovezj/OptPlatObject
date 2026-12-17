<script setup>
/**
 * @author: 魏阳阳
 * @desc: ITSM 脚本重跑页面（脚本任务查询与单条/批量重新执行）
 * @date: 2026-12-16
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { CopyDocument, Refresh, VideoPlay } from '@element-plus/icons-vue'
import ItsmEmptyState from '@/itsm/components/ItsmEmptyState.vue'
import { execItsmScript, getItsmScriptList, getItsmScriptNames } from './api/itsmScriptApi.js'

// 执行结果可选项（成功 / 失败 / 全部），默认全部，筛选在前端完成
const STATUS_OPTIONS = [
  { label: '成功', value: 'success' },
  { label: '失败', value: 'fail' },
  { label: '全部', value: 'all' },
]

// 重新执行可选项（是 / 否 / 执行中 / 全部），默认全部，筛选在前端完成
const RE_EXEC_OPTIONS = [
  { label: '是', value: 'yes' },
  { label: '否', value: 'no' },
  { label: '执行中', value: 'executing' },
  { label: '全部', value: 'all' },
]

const PAGE_SIZES = [20, 50, 100, 500]

// 日期时间格式化：YYYY-MM-DD HH:mm:ss
function formatDateTime(date) {
  const pad = (num) => String(num).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

// 默认日期范围：近一个小时（当前时间往前推 1 小时 ~ 当前时间）
function recentHourRange() {
  const end = new Date()
  const start = new Date(end.getTime() - 60 * 60 * 1000)
  return [formatDateTime(start), formatDateTime(end)]
}

const datePickerDefaultTime = [new Date(2000, 0, 1, 0, 0, 0), new Date(2000, 0, 1, 23, 59, 59)]

// 当前登录信维通的用户（执行接口上传，用于记录执行操作人）
const currentUsername = (sessionStorage.getItem('user') || '').trim()

// ==================== 搜索条件 ====================
const scriptName = ref('')
// 当前表格数据所属的脚本名称（接口返回的 current_script，执行时随 task_id_list 一并传给后端）
const loadedScriptName = ref('')
const scriptsList = ref([])
const execResultFilter = ref('all')
const reExecFilter = ref('all')
const dateRange = ref(recentHourRange())

// ==================== 数据与加载状态 ====================
const rawTasks = ref([])
const loading = ref(false)
const refreshing = ref(false)
const scriptsLoading = ref(false)
const batchExecuting = ref(false)
const executingTaskId = ref('')

// ==================== 表格选择与分页 ====================
const tableRef = ref(null)
// 勾选的任务号集合：按当前页全量 task_id 维护，不受懒加载只渲染 20 条影响
const selectedIds = ref(new Set())
const currentPage = ref(1)
const pageSize = ref(20)

// 执行结果归一化：兼容 success/fail 与中文 成功/失败
function normalizeStatus(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (['success', '成功', 'ok', 'true', '1'].includes(text)) return 'success'
  if (['fail', 'failed', '失败', 'error', 'false', '0'].includes(text)) return 'fail'
  return text
}

function statusText(value) {
  const status = normalizeStatus(value)
  if (status === 'success') return '成功'
  if (status === 'fail') return '失败'
  return value || '-'
}

// 重新执行归一化：兼容 是/否/执行中 与 true/false/executing
function normalizeReExec(value) {
  if (value === true || value === 1) return 'yes'
  const text = String(value ?? '').trim().toLowerCase()
  if (['是', 'yes', 'y', 'true', '1'].includes(text)) return 'yes'
  if (['否', 'no', 'n', 'false', '0'].includes(text)) return 'no'
  if (['执行中', 'executing', 'running', 'doing', '2'].includes(text)) return 'executing'
  return ''
}

function reExecText(value) {
  const flag = normalizeReExec(value)
  if (flag === 'yes') return '是'
  if (flag === 'no') return '否'
  if (flag === 'executing') return '执行中'
  return value || '-'
}

function reExecClass(value) {
  const flag = normalizeReExec(value)
  if (flag === 'yes') return 'is-yes'
  if (flag === 'executing') return 'is-executing'
  if (flag === 'no') return 'is-no'
  return 'is-no'
}

// 执行耗时：后端返回纯数字字符串，前端展示时追加单位 s（已带单位则不重复追加）
function formatDuration(value) {
  const text = String(value ?? '').trim()
  if (!text || text === '-') return '-'
  return /s$/i.test(text) ? text : `${text}s`
}

// 版本号：后端返回不带 v 前缀，前端展示时追加 v（已带前缀则不重复追加）
function formatVersion(value) {
  const text = String(value ?? '').trim()
  if (!text || text === '-') return '-'
  return /^v/i.test(text) ? text : `v${text}`
}

// 不可再次执行的任务（重新执行=是 / 执行中）：不允许勾选，也不允许单行执行
function isExecLocked(row) {
  const flag = normalizeReExec(row?.exec_again)
  return flag === 'yes' || flag === 'executing'
}

// 行样式：重新执行=“是”置灰；重新执行=“否”淡红底；重新执行=“执行中”淡橙底
function tableRowClassName({ row }) {
  const flag = normalizeReExec(row?.exec_again)
  if (flag === 'yes') return 'is-reexec-row'
  if (flag === 'no') return 'is-reexec-no'
  if (flag === 'executing') return 'is-executing-row'
  return ''
}

// 本地筛选：执行结果 + 重新执行（后端返回全部数据）
const filteredTasks = computed(() => {
  const status = execResultFilter.value
  const reExec = reExecFilter.value
  return rawTasks.value.filter((row) => {
    if (status !== 'all' && normalizeStatus(row.exec_status) !== status) return false
    if (reExec !== 'all' && normalizeReExec(row.exec_again) !== reExec) return false
    return true
  })
})

// 当前页数据
const pagedTasks = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value
  return filteredTasks.value.slice(start, start + pageSize.value)
})

// ==================== 当前页懒加载渲染 ====================
// 每页最大 500 条时一次性渲染会卡顿：首次只渲染 20 条，滚动到底部再追加 20 条
const LAZY_STEP = 20
const renderedCount = ref(LAZY_STEP)
const tableScrollEl = ref(null)
const visibleTasks = computed(() => pagedTasks.value.slice(0, renderedCount.value))
const hasMoreTasks = computed(() => renderedCount.value < pagedTasks.value.length)

// ==================== 勾选：按当前页全量数据管理 ====================
// 可勾选任务：排除“重新执行=是 / 执行中”的行
const selectableTasks = computed(() => pagedTasks.value.filter((row) => !isExecLocked(row)))
const selectedCount = computed(() => selectedIds.value.size)
const pageSelectedCount = computed(() => {
  const set = selectedIds.value
  return selectableTasks.value.reduce((count, row) => count + (set.has(row.task_id) ? 1 : 0), 0)
})
const allPageSelected = computed(() => selectableTasks.value.length > 0 && pageSelectedCount.value === selectableTasks.value.length)
const isPageIndeterminate = computed(() => pageSelectedCount.value > 0 && pageSelectedCount.value < selectableTasks.value.length)

function isTaskSelected(row) {
  return selectedIds.value.has(row.task_id)
}

function handleToggleTask(row, checked) {
  if (!row?.task_id || isExecLocked(row)) return
  const next = new Set(selectedIds.value)
  if (checked) next.add(row.task_id)
  else next.delete(row.task_id)
  selectedIds.value = next
}

// 表头全选 / 取消全选：仅针对当前页可勾选任务（排除“重新执行=是 / 执行中”的行）
function handleToggleSelectAll(checked) {
  const next = new Set(selectedIds.value)
  selectableTasks.value.forEach((row) => {
    if (!row.task_id) return
    if (checked) next.add(row.task_id)
    else next.delete(row.task_id)
  })
  selectedIds.value = next
}

function clearSelected() {
  if (selectedIds.value.size) selectedIds.value = new Set()
}

function handleTableScroll() {
  const el = tableScrollEl.value
  if (!el || !hasMoreTasks.value) return
  // 滚动接近底部时继续追加渲染 20 条
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 40) {
    renderedCount.value = Math.min(renderedCount.value + LAZY_STEP, pagedTasks.value.length)
  }
}

function unbindTableScroll() {
  if (tableScrollEl.value) {
    tableScrollEl.value.removeEventListener('scroll', handleTableScroll)
    tableScrollEl.value = null
  }
}

function bindTableScroll() {
  unbindTableScroll()
  nextTick(() => {
    const root = tableRef.value?.$el
    const wrap = root?.querySelector?.('.el-table__body-wrapper .el-scrollbar__wrap')
      || root?.querySelector?.('.el-scrollbar__wrap')
    if (!wrap) return
    tableScrollEl.value = wrap
    wrap.addEventListener('scroll', handleTableScroll, { passive: true })
  })
}

// 页切换 / 每页条数变化 / 数据或筛选变化：回到首屏只渲染 20 条并回到顶部，同时清空勾选
function resetLazyRender() {
  renderedCount.value = LAZY_STEP
  clearSelected()
  nextTick(() => {
    if (tableScrollEl.value) tableScrollEl.value.scrollTop = 0
  })
}

watch([currentPage, pageSize, filteredTasks], () => {
  resetLazyRender()
})

onBeforeUnmount(() => {
  // 页面卸载时作废未完成的请求（并中断在途请求），释放滚动监听与提示定时器
  requestSeq += 1
  abortTasksRequest()
  loading.value = false
  unbindTableScroll()
  if (copyTipTimer) clearTimeout(copyTipTimer)
  if (topToastTimer) clearTimeout(topToastTimer)
})

// ==================== 任务号点击复制 ====================
// 悬停提示：跟随鼠标的主题提示框
const copyTip = ref({ visible: false, text: '点击复制任务号', x: 0, y: 0 })
// 顶部居中提示框：复制结果 / 执行结果 / 警告统一使用同一套主题
// type：success 成功（蓝紫渐变）/ error 失败（红色渐变）/ warning 警告（橙色渐变）
const topToast = ref({ visible: false, text: '', type: 'success' })
let copyTipTimer = null
let topToastTimer = null

// 顶部居中展示提示（与复制提示同主题）
function showTopToast(text, type = 'success', duration = 2000) {
  topToast.value = { visible: true, text, type }
  if (topToastTimer) clearTimeout(topToastTimer)
  topToastTimer = setTimeout(() => {
    topToastTimer = null
    topToast.value = { ...topToast.value, visible: false }
  }, duration)
}

function copyTipPoint(event) {
  return {
    x: Math.min((event?.clientX || 0) + 12, Math.max(12, window.innerWidth - 300)),
    y: Math.min((event?.clientY || 0) + 18, window.innerHeight - 36),
  }
}

// 表格单元格文本溢出时，悬停展示完整内容的主题提示框
function showCellTip(event, text) {
  const el = event?.currentTarget
  if (!el || el.scrollWidth <= el.clientWidth + 1) return
  copyTip.value = { visible: true, text: String(text ?? ''), ...copyTipPoint(event) }
}

// 悬停提示：不使用浏览器原生 title，统一用主题提示框
function showCopyHoverTip(event) {
  copyTip.value = { visible: true, text: '点击复制任务号', ...copyTipPoint(event) }
}

function moveCopyTip(event) {
  if (!copyTip.value.visible) return
  copyTip.value = { ...copyTip.value, ...copyTipPoint(event) }
}

function hideCopyTip() {
  if (!copyTip.value.visible) return
  copyTip.value = { ...copyTip.value, visible: false }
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

async function copyTaskId(event, value) {
  const text = String(value ?? '').trim()
  if (!text || text === '-') return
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
  // 点击后收起悬停提示，改为顶部居中提示框展示结果
  hideCopyTip()
  showTopToast(ok ? `任务号 ${text} 已复制` : '任务号复制失败', ok ? 'success' : 'error')
}

// 序号跨页连续
function indexMethod(index) {
  return (currentPage.value - 1) * pageSize.value + index + 1
}

// ==================== 执行确认弹窗 ====================
const confirmDialog = ref({ visible: false, title: '', message: '', kind: '', tasks: [], row: null })

// ==================== 任务执行参数查看 ====================
const argsDialog = ref({ visible: false, taskId: '', text: '' })

// 参数兼容对象或 JSON 字符串，统一格式化为缩进 JSON 文本
function formatTaskArgs(args) {
  if (args === null || args === undefined || args === '') return '{}'
  if (typeof args === 'string') {
    try {
      return JSON.stringify(JSON.parse(args), null, 2)
    } catch {
      return args
    }
  }
  try {
    return JSON.stringify(args, null, 2)
  } catch {
    return String(args)
  }
}

function handleViewArgs(row) {
  argsDialog.value = {
    visible: true,
    taskId: row?.task_id || '',
    text: formatTaskArgs(row?.args),
  }
}

function closeArgsDialog() {
  argsDialog.value = { ...argsDialog.value, visible: false }
}

// 一键复制弹窗中的参数 JSON 文本
async function handleCopyArgs() {
  const text = argsDialog.value.text || ''
  if (!text) {
    showTopToast('暂无可复制的参数', 'warning')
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
  const taskId = argsDialog.value.taskId
  const subject = taskId ? `任务号 ${taskId} 参数` : '任务参数'
  showTopToast(ok ? `${subject}已复制` : `${subject}复制失败`, ok ? 'success' : 'error')
}

// 筛选变化后回到第一页并清空勾选
watch([execResultFilter, reExecFilter], () => {
  currentPage.value = 1
  clearSelected()
})

watch(pageSize, () => {
  currentPage.value = 1
})

watch(filteredTasks, () => {
  const maxPage = Math.max(1, Math.ceil(filteredTasks.value.length / pageSize.value))
  if (currentPage.value > maxPage) currentPage.value = maxPage
})

// ==================== 接口请求 ====================
let requestSeq = 0
// 当前任务列表查询的 AbortController：用于取消长达几分钟的请求
let tasksAbortController = null

function isCanceledError(error) {
  return error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError' || error?.name === 'AbortError'
}

function abortTasksRequest() {
  if (tasksAbortController) {
    tasksAbortController.abort()
    tasksAbortController = null
  }
}

// 组装查询条件：初始化时不传脚本名（由后端返回默认脚本 current_script）
function buildQueryParams({ withScript = true } = {}) {
  const params = {}
  if (withScript && scriptName.value) params.script_name = scriptName.value
  // 执行时间不允许为空：异常为空时兜底使用近 1 小时
  if (!Array.isArray(dateRange.value) || dateRange.value.length !== 2 || !dateRange.value[0] || !dateRange.value[1]) {
    dateRange.value = recentHourRange()
  }
  params.start_time = dateRange.value[0]
  params.end_time = dateRange.value[1]
  return params
}

function applyResponse(response) {
  const data = response.data || {}
  scriptName.value = data.current_script || scriptName.value || ''
  // 记录当前数据所属脚本：表格数据与脚本名称保持一致，执行接口传参使用
  loadedScriptName.value = data.current_script || scriptName.value
  rawTasks.value = Array.isArray(data.task_list) ? data.task_list : []
}

async function loadScriptTasks({ initial = false } = {}) {
  const seq = ++requestSeq
  // 取消上一次未完成的查询，避免长请求堆积
  abortTasksRequest()
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  tasksAbortController = controller
  loading.value = true
  try {
    const response = await getItsmScriptList(buildQueryParams({ withScript: !initial }), {
      signal: controller?.signal,
    })
    if (seq !== requestSeq) return
    if (!response || response.status !== 'success') {
      throw new Error(response?.message || '查询失败')
    }
    applyResponse(response)
    currentPage.value = 1
    clearSelected()
    await nextTick()
    bindTableScroll()
  } catch (error) {
    if (seq !== requestSeq) return
    // 主动取消不当作失败处理
    if (isCanceledError(error)) return
    showTopToast('脚本任务加载失败：' + (error.message || '未知错误'), 'error', 2600)
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      if (tasksAbortController === controller) tasksAbortController = null
    }
  }
}

// 取消当前任务列表查询（长请求可随时中断）
function handleCancelQuery() {
  if (!loading.value) return
  requestSeq += 1
  abortTasksRequest()
  loading.value = false
  showTopToast('已取消查询', 'warning', 1600)
}

// 获取脚本名称清单（轻量接口）：初始化与下拉展开时调用
async function loadScriptNames(scriptNameParam = '') {
  scriptsLoading.value = true
  try {
    const response = await getItsmScriptNames(scriptNameParam)
    if (response?.status !== 'success') return null
    const data = response.data || {}
    const list = Array.isArray(data.scripts_list) ? data.scripts_list : []
    if (!list.length) return data
    scriptsList.value = list
    if (!scriptName.value || !list.includes(scriptName.value)) {
      scriptName.value = data.current_script || list[0]
    }
    return data
  } catch {
    // 脚本清单获取失败不影响已有选项
    return null
  } finally {
    scriptsLoading.value = false
  }
}

// 脚本名称下拉展开：刷新脚本清单（保持当前选中脚本不被覆盖）
async function handleScriptsVisible(visible) {
  if (!visible || scriptsLoading.value) return
  await loadScriptNames(scriptName.value)
}

// 执行时间变化：不允许为空，清除后自动回填近 1 小时并重新查询
function handleDateRangeChange(value) {
  const valid = Array.isArray(value) && value.length === 2 && value[0] && value[1]
  if (!valid) {
    dateRange.value = recentHourRange()
  }
  handleRefresh()
}

// 刷新按钮：按搜索栏条件（脚本名称 + 日期范围）请求接口
async function handleRefresh() {
  // 数据加载中不允许重复触发刷新
  if (refreshing.value || loading.value) return
  refreshing.value = true
  try {
    await loadScriptTasks()
  } finally {
    refreshing.value = false
  }
}

// ==================== 执行操作 ====================
// tasks 为任务数组，每项包含 task_id 与 args（执行参数 JSON）；
// 上传时每条任务补充执行人 username 与脚本名称 script_name
async function runExec(tasks) {
  const script = loadedScriptName.value || scriptName.value
  const taskList = (tasks || [])
    .map((item) => {
      if (typeof item === 'string') {
        return {
          task_id: item.trim(),
          args: {},
          username: currentUsername,
          script_name: script,
        }
      }
      return {
        task_id: String(item?.task_id ?? '').trim(),
        args: item?.args ?? {},
        username: item?.username || currentUsername,
        script_name: item?.script_name || script,
      }
    })
    .filter((item) => item.task_id)
  if (!taskList.length) throw new Error('缺少任务号')
  // 脚本名称一并传给后端（优先取当前表格数据所属脚本，避免下拉已改但未刷新导致不一致）
  const response = await execItsmScript(taskList, script)
  if (!response || response.status !== 'success') {
    throw new Error(response?.message || '执行失败')
  }
  return response.data || {}
}

// 批量执行：按选中集合生成 [{ task_id, args }]（含未渲染但已全选的任务），点击先弹确认框
function handleBatchExec() {
  // 数据加载中不允许触发批量执行
  if (batchExecuting.value || loading.value) return
  const ids = Array.from(selectedIds.value).filter(Boolean)
  if (!ids.length) {
    showTopToast('请先在表格中勾选需要执行的任务', 'warning')
    return
  }
  // 当前页全部任务索引（pagedTasks 包含完整当前页数据，可取到未渲染行的 args）
  const taskMap = new Map(pagedTasks.value.map((row) => [row.task_id, row]))
  const tasks = ids.map((id) => ({
    task_id: id,
    args: taskMap.get(id)?.args ?? {},
  }))
  confirmDialog.value = {
    visible: true,
    title: '批量执行确认',
    message: `确认要批量执行选中的 ${tasks.length} 条任务吗？`,
    kind: 'batch',
    tasks,
    row: null,
  }
}

// 单行执行：取当前行的 task_id 与 args，点击先弹确认框
function handleRowExec(row) {
  if (!row?.task_id || executingTaskId.value) return
  // 重新执行=是 / 执行中的行不允许再次执行
  if (isExecLocked(row)) return
  // 表格已多选时不允许单行执行，弹出提示
  if (selectedCount.value > 1) {
    showTopToast(`已多选 ${selectedCount.value} 条任务，不允许单行执行，请取消多选或使用批量执行`, 'warning', 2600)
    return
  }
  confirmDialog.value = {
    visible: true,
    title: '执行确认',
    message: `确认要执行任务号 ${row.task_id} 吗？`,
    kind: 'row',
    tasks: [{ task_id: row.task_id, args: row.args ?? {} }],
    row,
  }
}

// 确认执行：根据待确认类型调用对应执行逻辑
async function handleConfirmExec() {
  const pending = { ...confirmDialog.value }
  confirmDialog.value = { ...confirmDialog.value, visible: false }
  if (pending.kind === 'batch') {
    if (batchExecuting.value) return
    const tasks = pending.tasks || []
    if (!tasks.length) return
    batchExecuting.value = true
    try {
      await runExec(tasks)
      showTopToast(`已提交 ${tasks.length} 个任务执行`, 'success')
      await loadScriptTasks()
    } catch (error) {
      showTopToast('批量执行失败：' + (error.message || '未知错误'), 'error', 2600)
    } finally {
      batchExecuting.value = false
    }
    return
  }
  if (pending.kind === 'row') {
    const row = pending.row
    if (!row?.task_id || executingTaskId.value) return
    executingTaskId.value = row.task_id
    try {
      await runExec([{ task_id: row.task_id, args: row.args ?? {} }])
      showTopToast(`任务号 ${row.task_id} 已提交执行`, 'success')
      await loadScriptTasks()
    } catch (error) {
      showTopToast('执行失败：' + (error.message || '未知错误'), 'error', 2600)
    } finally {
      executingTaskId.value = ''
    }
  }
}

function cancelConfirmExec() {
  confirmDialog.value = { ...confirmDialog.value, visible: false }
}

// ==================== 页面初始化 ====================
function resetState() {
  scriptName.value = ''
  loadedScriptName.value = ''
  scriptsList.value = []
  execResultFilter.value = 'all'
  reExecFilter.value = 'all'
  dateRange.value = recentHourRange()
  rawTasks.value = []
  clearSelected()
  currentPage.value = 1
  pageSize.value = 20
  executingTaskId.value = ''
  batchExecuting.value = false
  refreshing.value = false
  scriptsLoading.value = false
}

async function handleOpen() {
  resetState()
  // 页面内容渲染后绑定表格滚动监听（懒加载追加渲染）
  bindTableScroll()
  // 初始化时同时调用：获取脚本名称接口 + 获取任务列表接口
  const [namesData] = await Promise.all([
    loadScriptNames(''),
    loadScriptTasks({ initial: true }),
  ])
  // 任务列表响应异常时，用脚本清单返回的默认脚本兜底
  if (!scriptName.value && namesData?.current_script) {
    scriptName.value = namesData.current_script
  }
}

// 页面进入即加载脚本名称与任务列表
handleOpen()
</script>

<template>
  <div class="itsm-script-rerun-page">
    <!-- 页面头部 -->
    <div class="script-exec-page-header">
      <div class="script-exec-header">
        <div class="script-exec-header-icon">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M7 9l3 3-3 3" />
            <path d="M12.5 15H17" />
          </svg>
        </div>
        <div class="script-exec-header-text">
          <span class="script-exec-title">脚本重跑</span>
          <span class="script-exec-subtitle">按脚本与时间范围查看执行任务，支持单条与批量重新执行</span>
        </div>
      </div>
    </div>

    <div class="script-exec-body">
      <!-- 搜索栏 -->
      <div class="script-exec-filter-bar">
        <div class="filter-item">
          <span class="filter-label">脚本名称</span>
          <el-select
            v-model="scriptName"
            class="filter-select script-select"
            placeholder="请选择脚本"
            :loading="scriptsLoading"
            :disabled="loading"
            popper-class="script-exec-dropdown"
            no-data-text="暂无脚本"
            @visible-change="handleScriptsVisible"
            @change="handleRefresh"
          >
            <el-option v-for="name in scriptsList" :key="name" :label="name" :value="name" />
          </el-select>
        </div>

        <div class="filter-item">
          <span class="filter-label">执行结果</span>
          <el-select v-model="execResultFilter" class="filter-select" :disabled="loading" popper-class="script-exec-dropdown">
            <el-option v-for="item in STATUS_OPTIONS" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </div>

        <div class="filter-item">
          <span class="filter-label">重新执行</span>
          <el-select v-model="reExecFilter" class="filter-select reexec-select" :disabled="loading" popper-class="script-exec-dropdown">
            <el-option v-for="item in RE_EXEC_OPTIONS" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </div>

        <div class="filter-item">
          <span class="filter-label">执行时间</span>
          <el-date-picker
            v-model="dateRange"
            class="filter-date"
            type="datetimerange"
            :disabled="loading"
            popper-class="script-exec-dropdown"
            start-placeholder="开始时间"
            end-placeholder="结束时间"
            range-separator="至"
            value-format="YYYY-MM-DD HH:mm:ss"
            :default-time="datePickerDefaultTime"
            unlink-panels
            clearable
            @change="handleDateRangeChange"
          />
        </div>

        <span class="filter-divider" aria-hidden="true"></span>

        <!-- 刷新按钮紧靠筛选组左侧：数据加载中禁用 -->
        <el-button
          class="gradient-btn"
          type="primary"
          :icon="Refresh"
          :loading="refreshing"
          :disabled="loading"
          @click="handleRefresh"
        >
          刷新
        </el-button>

        <!-- 批量执行保持在最右侧 -->
        <div class="filter-actions">
          <el-button
            class="gradient-btn"
            type="primary"
            :icon="VideoPlay"
            :loading="batchExecuting"
            :disabled="loading"
            @click="handleBatchExec"
          >
            批量执行
          </el-button>
        </div>
      </div>

      <!-- 任务表格 -->
      <div class="script-exec-table-wrap">
        <el-table
          ref="tableRef"
          :data="visibleTasks"
          row-key="task_id"
          height="100%"
          border
          class="script-exec-table"
          :row-class-name="tableRowClassName"
          :header-cell-style="{ textAlign: 'center', fontSize: '12px', fontWeight: '600' }"
          :cell-style="{ textAlign: 'center' }"
        >
          <!-- 勾选列：自行维护选中集合，表头全选针对当前页全部数据（含懒加载尚未渲染的行） -->
          <el-table-column width="46" align="center">
            <template #header>
              <el-checkbox
                :model-value="allPageSelected"
                :indeterminate="isPageIndeterminate"
                :disabled="!selectableTasks.length"
                @update:model-value="handleToggleSelectAll"
              />
            </template>
            <template #default="{ row }">
              <el-checkbox
                :model-value="isTaskSelected(row)"
                :disabled="isExecLocked(row)"
                @update:model-value="(checked) => handleToggleTask(row, checked)"
              />
            </template>
          </el-table-column>

          <el-table-column label="序号" type="index" width="56" align="center" :index="indexMethod" />

          <!-- 任务号：按 31 个英文字符宽度固定（不参与剩余宽度拉伸），点击可复制；提示统一用页面主题提示框 -->
          <el-table-column label="任务号" width="250">
            <template #default="{ row }">
              <span
                class="mono copy-text"
                @mouseenter="showCopyHoverTip($event)"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
                @click.stop="copyTaskId($event, row.task_id)"
              >{{ row.task_id || '-' }}</span>
            </template>
          </el-table-column>

          <!-- 脚本名称：按 18 个中文字符宽度固定（不参与剩余宽度拉伸），超出不换行、悬停展示全名 -->
          <el-table-column label="脚本名称" width="244">
            <template #default="{ row }">
              <span
                class="script-name cell-ellipsis"
                @mouseenter="showCellTip($event, row.script_name)"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
              >{{ row.script_name || '-' }}</span>
            </template>
          </el-table-column>

          <!-- 执行参数：点击查看 JSON 格式参数 -->
          <el-table-column label="参数" width="74">
            <template #default="{ row }">
              <el-button class="row-view-btn" type="primary" size="small" @click.stop="handleViewArgs(row)">查看</el-button>
            </template>
          </el-table-column>

          <el-table-column label="开始时间" min-width="140">
            <template #default="{ row }">
              <span
                class="time-text cell-ellipsis"
                @mouseenter="showCellTip($event, row.exec_time)"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
              >{{ row.exec_time || '-' }}</span>
            </template>
          </el-table-column>

          <el-table-column label="ITSM 用户" min-width="112">
            <template #default="{ row }">
              <span
                class="cell-ellipsis"
                @mouseenter="showCellTip($event, row.exec_user)"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
              >{{ row.exec_user || '-' }}</span>
            </template>
          </el-table-column>

          <el-table-column label="执行耗时" min-width="78">
            <template #default="{ row }">
              <span
                class="time-text cell-ellipsis"
                @mouseenter="showCellTip($event, formatDuration(row.task_duration))"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
              >{{ formatDuration(row.task_duration) }}</span>
            </template>
          </el-table-column>

          <el-table-column label="版本" min-width="70">
            <template #default="{ row }">
              <span
                class="mono cell-ellipsis"
                @mouseenter="showCellTip($event, formatVersion(row.script_version))"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
              >{{ formatVersion(row.script_version) }}</span>
            </template>
          </el-table-column>

          <el-table-column label="执行结果" min-width="82">
            <template #default="{ row }">
              <span class="status-tag" :class="normalizeStatus(row.exec_status) === 'fail' ? 'is-fail' : 'is-success'">
                {{ statusText(row.exec_status) }}
              </span>
            </template>
          </el-table-column>

          <el-table-column label="重新执行" min-width="82">
            <template #default="{ row }">
              <span class="again-tag" :class="reExecClass(row.exec_again)">
                <span class="again-text">{{ reExecText(row.exec_again) }}</span>
              </span>
            </template>
          </el-table-column>

          <!-- 执行人：最近一次执行操作的信维通登录用户 -->
          <el-table-column label="执行人" min-width="95">
            <template #default="{ row }">
              <span
                class="operator-name cell-ellipsis"
                @mouseenter="showCellTip($event, row.username)"
                @mousemove="moveCopyTip"
                @mouseleave="hideCopyTip"
              >{{ row.username || '-' }}</span>
            </template>
          </el-table-column>

          <el-table-column label="操作" width="90" fixed="right">
            <template #default="{ row }">
              <el-button
                class="row-exec-btn"
                type="primary"
                size="small"
                :loading="executingTaskId === row.task_id"
                :disabled="isExecLocked(row) || (Boolean(executingTaskId) && executingTaskId !== row.task_id)"
                @click="handleRowExec(row)"
              >
                执行
              </el-button>
            </template>
          </el-table-column>

          <!-- 空数据统一空态（加载中由自定义加载图形占位，避免空态透出） -->
          <template #empty>
            <ItsmEmptyState
              v-if="!loading"
              icon="table"
              title="暂无执行任务"
              description="当前脚本与时间范围内没有可展示的执行任务"
            />
          </template>
        </el-table>

        <!-- 自定义任务加载图形（替代默认转圈圈） -->
        <transition name="script-exec-fade">
          <div v-if="loading" class="script-exec-loading" role="status" aria-live="polite">
            <div class="script-exec-loader">
              <span class="loader-ring"></span>
              <span class="loader-ring loader-ring--soft"></span>
              <span class="loader-core">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M7 9l3 3-3 3" />
                  <path d="M12.5 15H17" />
                </svg>
              </span>
            </div>
            <div class="loader-text">
              <span>任务加载中</span>
              <span class="loader-dots"><i></i><i></i><i></i></span>
            </div>
            <button type="button" class="script-exec-cancel-btn" @click="handleCancelQuery">取消查询</button>
          </div>
        </transition>

        <!-- 分页：纳入表格卡片内 -->
        <div class="script-exec-pagination">
          <span class="pagination-tip">
            已选 <strong>{{ selectedCount }}</strong> 条，共 <strong>{{ filteredTasks.length }}</strong> 条
            <template v-if="hasMoreTasks">
              ，当前页已渲染 <strong>{{ visibleTasks.length }}</strong>/<strong>{{ pagedTasks.length }}</strong> 条（向下滚动继续加载）
            </template>
          </span>
          <el-pagination
            v-model:current-page="currentPage"
            v-model:page-size="pageSize"
            :page-sizes="PAGE_SIZES"
            :total="filteredTasks.length"
            background
            size="small"
            layout="total, sizes, prev, pager, next, jumper"
          />
        </div>
      </div>
    </div>

  <!-- 执行确认弹窗：批量执行 / 单行执行共用，主题与页面保持一致 -->
  <el-dialog
    :model-value="confirmDialog.visible"
    class="script-exec-confirm-dialog"
    width="440px"
    top="22%"
    append-to-body
    destroy-on-close
    :show-close="false"
    :close-on-click-modal="false"
    @close="cancelConfirmExec"
  >
    <div class="script-exec-confirm">
      <div class="script-exec-confirm-icon">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke-opacity="0.55" />
          <path d="M12 7.4v5.4" />
          <circle cx="12" cy="16.4" r="0.95" fill="#fff" stroke="none" />
        </svg>
      </div>
      <div class="script-exec-confirm-content">
        <div class="script-exec-confirm-title">{{ confirmDialog.title }}</div>
        <div class="script-exec-confirm-message">{{ confirmDialog.message }}</div>
      </div>
    </div>
    <div class="script-exec-confirm-actions">
      <el-button class="confirm-cancel-btn" @click="cancelConfirmExec">取消</el-button>
      <el-button class="gradient-btn" type="primary" @click="handleConfirmExec">确认执行</el-button>
    </div>
  </el-dialog>

  <!-- 任务执行参数查看模态框 -->
  <el-dialog
    :model-value="argsDialog.visible"
    class="script-exec-args-dialog"
    width="720px"
    top="10%"
    append-to-body
    destroy-on-close
    :close-on-click-modal="false"
    style="user-select: text"
    @close="closeArgsDialog"
  >
    <template #header>
      <div class="script-exec-args-header">
        <div class="script-exec-header">
          <div class="script-exec-header-icon">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M8 4c-1.7 0-2.5.8-2.5 2.5v2.2c0 1.2-.7 2-2.5 2.3 1.8.3 2.5 1.1 2.5 2.3v2.2C5.5 19.2 6.3 20 8 20" />
              <path d="M16 4c1.7 0 2.5.8 2.5 2.5v2.2c0 1.2.7 2 2.5 2.3-1.8.3-2.5 1.1-2.5 2.3v2.2c0 1.7-.8 2.5-2.5 2.5" />
            </svg>
          </div>
          <div class="script-exec-header-text">
            <span class="script-exec-title">任务执行参数</span>
            <span class="script-exec-subtitle">任务号：{{ argsDialog.taskId || '-' }}（JSON 格式）</span>
          </div>
        </div>
        <el-button class="gradient-btn" type="primary" :icon="CopyDocument" @click="handleCopyArgs">
          复制
        </el-button>
      </div>
    </template>
    <div class="script-exec-args-body">
      <el-scrollbar max-height="360px">
        <pre class="script-exec-args-code">{{ argsDialog.text }}</pre>
      </el-scrollbar>
    </div>
  </el-dialog>

  <!-- 任务号悬停提示：跟随鼠标，与页面主题一致 -->
  <Teleport to="body">
    <div
      v-if="copyTip.visible"
      class="script-exec-copy-tip"
      :style="{ left: `${copyTip.x}px`, top: `${copyTip.y}px` }"
    >{{ copyTip.text }}</div>
  </Teleport>

  <!-- 顶部居中提示：复制结果、执行结果、警告统一主题 -->
  <Teleport to="body">
    <transition name="script-exec-toast">
      <div
        v-if="topToast.visible"
        class="script-exec-top-toast"
        :class="`is-${topToast.type}`"
        role="status"
        aria-live="polite"
      >
        <svg v-if="topToast.type === 'success'" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke-opacity="0.55" />
          <path d="M8 12.2l2.7 2.7L16 9.4" />
        </svg>
        <svg v-else-if="topToast.type === 'warning'" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke-opacity="0.55" />
          <path d="M12 7.5v5.2" />
          <circle cx="12" cy="16.4" r="0.9" fill="#fff" stroke="none" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke-opacity="0.55" />
          <path d="M9 9l6 6M15 9l-6 6" />
        </svg>
        <span>{{ topToast.text }}</span>
      </div>
    </transition>
  </Teleport>
  </div>
</template>

<style scoped>
/* ==================== 页面容器：撑满主内容区，蓝紫主题（Element Plus 组件同步生效） ==================== */
.itsm-script-rerun-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  gap: 12px;
  box-sizing: border-box;
  overflow: hidden;
  user-select: none;
  --el-color-primary: #5b7fff;
  --el-color-primary-light-3: #8aa4ff;
  --el-color-primary-light-5: #b0c2ff;
  --el-color-primary-light-7: #d3ddff;
  --el-color-primary-light-8: #e4eaff;
  --el-color-primary-light-9: #f2f5ff;
  --el-color-primary-dark-2: #4a6ee0;
  /* 表格主题：与 ITSM 明细表一致 */
  --el-table-header-bg-color: #e6ecfa;
  --el-table-header-text-color: #303133;
  --el-table-text-color: #606266;
  --el-table-border-color: #e7ecf5;
  --el-table-row-hover-bg-color: #f5f8ff;
  --el-table-current-row-bg-color: #f2f5ff;
  --el-table-bg-color: #ffffff;
  --el-table-tr-bg-color: #ffffff;
}

/* 页面头部卡片：与 ITSM 页面头部一致的白色圆角卡片 */
.script-exec-page-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  background: #fff;
  border-radius: 12px;
  padding: 14px 20px;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
}

.script-exec-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.script-exec-header-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.3);
}

.script-exec-header-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.script-exec-title {
  font-size: 16px;
  font-weight: 700;
  color: #303133;
  line-height: 1.35;
}

.script-exec-subtitle {
  font-size: 12px;
  color: #909399;
  line-height: 1.4;
}

.script-exec-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ==================== 搜索栏：与 ITSM 拓扑筛选栏同一主题 ==================== */
.script-exec-filter-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 12px;
  padding: 12px 16px;
  background: #fff;
  border-radius: 12px;
  border: 1px solid #e4e7ed;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
}

.filter-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.filter-label {
  display: inline-flex;
  align-items: center;
  height: 32px;
  line-height: 32px;
  font-size: 13px;
  font-weight: 600;
  color: #606266;
  white-space: nowrap;
}

.filter-divider {
  width: 2px;
  height: 20px;
  margin: 0 2px;
  flex-shrink: 0;
  border-radius: 1px;
  background: #dde2ec;
}

.filter-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.filter-select {
  width: 80px;
}

.reexec-select {
  /* 稍放宽，保证“执行中”文本完整展示 */
  width: 90px;
}

.script-select {
  /* 宽度可完整展示 18 个中文字符 */
  width: 200px;
}

.filter-date {
  /* Element Plus 日期范围控件宽度由 CSS 变量控制，需同时覆盖变量与宽度 */
  --el-date-editor-datetimerange-width: 300px;
  --el-date-editor-width: 300px;
  width: 300px;
}

/* 下拉 / 日期控件统一 32px 高、8px 圆角，与 ITSM 筛选栏一致 */
.script-exec-filter-bar :deep(.el-select__wrapper) {
  min-height: 32px;
  height: 32px;
  border-radius: 8px;
  box-shadow: 0 0 0 1px #dcdfe6 inset !important;
  font-size: 12px;
  font-weight: 500;
  color: #606266;
}

.script-exec-filter-bar :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1px #5b7fff inset, 0 0 0 3px rgba(91, 127, 255, 0.12) !important;
}

.script-exec-filter-bar :deep(.el-select__selected-item),
.script-exec-filter-bar :deep(.el-select__placeholder) {
  font-size: 12px;
  font-weight: 500;
  color: #606266;
}

.script-exec-filter-bar :deep(.el-date-editor.el-input__wrapper) {
  width: 300px;
  height: 32px;
  padding: 0 8px;
  border-radius: 8px;
  box-shadow: 0 0 0 1px #dcdfe6 inset;
  font-size: 12px;
}

.script-exec-filter-bar :deep(.el-date-editor.el-input__wrapper.is-active) {
  box-shadow: 0 0 0 1px #5b7fff inset, 0 0 0 3px rgba(91, 127, 255, 0.12);
}

.script-exec-filter-bar :deep(.el-range-input) {
  font-size: 12px;
}

.script-exec-filter-bar :deep(.el-range-separator) {
  font-size: 12px;
  color: #909399;
}

/* 数据加载中：搜索栏控件禁用态视觉（置灰，不可修改选项） */
.script-exec-filter-bar :deep(.el-select__wrapper.is-disabled) {
  background: #f5f7fa;
  box-shadow: 0 0 0 1px #e4e7ed inset !important;
  color: #a8abb2;
  cursor: not-allowed;
}

.script-exec-filter-bar :deep(.el-select__wrapper.is-disabled .el-select__selected-item),
.script-exec-filter-bar :deep(.el-select__wrapper.is-disabled .el-select__placeholder) {
  color: #a8abb2;
  cursor: not-allowed;
}

.script-exec-filter-bar :deep(.el-date-editor.el-input__wrapper.is-disabled) {
  background: #f5f7fa;
  box-shadow: 0 0 0 1px #e4e7ed inset;
  cursor: not-allowed;
}

.script-exec-filter-bar :deep(.el-date-editor.is-disabled .el-range-input),
.script-exec-filter-bar :deep(.el-date-editor.is-disabled .el-range-separator) {
  color: #a8abb2;
  cursor: not-allowed;
}

/* 蓝紫渐变主按钮：与 ITSM 导出按钮 / 分段开关选中块一致 */
.gradient-btn.el-button {
  height: 32px;
  padding: 0 14px;
  border: none;
  border-radius: 8px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.28);
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  transition: box-shadow 0.2s ease;
}

.gradient-btn.el-button:hover,
.gradient-btn.el-button:focus {
  background: linear-gradient(135deg, #6b8aff 0%, #8558b2 100%);
  color: #fff;
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.42);
}

.gradient-btn.el-button.is-disabled,
.gradient-btn.el-button.is-loading {
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #fff;
  opacity: 0.75;
}

.filter-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

/* ==================== 表格卡片 ==================== */
.script-exec-table-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #fff;
  border-radius: 12px;
  border: 1px solid #e4e7ed;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.06);
  overflow: hidden;
}

/* ==================== 自定义任务加载图形：双环旋转 + 主题图标脉动 ==================== */
.script-exec-loading {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  border-radius: 12px;
  background: rgba(247, 249, 255, 0.82);
  backdrop-filter: blur(2px);
}

.script-exec-loader {
  position: relative;
  width: 64px;
  height: 64px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.loader-ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: conic-gradient(
    from 0deg,
    rgba(91, 127, 255, 0) 0deg,
    rgba(91, 127, 255, 0.22) 70deg,
    #5b7fff 190deg,
    #764ba2 310deg,
    rgba(118, 75, 162, 0) 360deg
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3px));
  animation: script-exec-ring-spin 0.95s linear infinite;
}

.loader-ring--soft {
  inset: -8px;
  opacity: 0.35;
  filter: blur(1px);
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px));
  animation: script-exec-ring-spin 2.2s linear infinite reverse;
}

.loader-core {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.32);
  animation: script-exec-core-pulse 1.6s ease-in-out infinite;
}

.loader-text {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 13px;
  font-weight: 600;
  color: #4a6ee0;
  letter-spacing: 0.5px;
}

/* 取消查询按钮：蓝紫主题渐变，末尾加一点橙色渐变与普通主按钮区分 */
.script-exec-cancel-btn {
  height: 30px;
  padding: 0 18px;
  border: none;
  border-radius: 8px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 55%, #ff9f43 100%);
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  line-height: 30px;
  cursor: pointer;
  box-shadow: 0 2px 6px rgba(255, 159, 67, 0.26);
  transition: background 0.2s ease, box-shadow 0.2s ease;
}

.script-exec-cancel-btn:hover,
.script-exec-cancel-btn:focus {
  background: linear-gradient(135deg, #6b8aff 0%, #8558b2 55%, #ffb366 100%);
  color: #fff;
  box-shadow: 0 4px 12px rgba(255, 159, 67, 0.4);
  outline: none;
}

.loader-dots {
  display: inline-flex;
  align-items: flex-end;
  gap: 3px;
  height: 14px;
  margin-left: 2px;
}

.loader-dots i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  animation: script-exec-dot-bounce 1.2s ease-in-out infinite;
}

.loader-dots i:nth-child(2) {
  animation-delay: 0.15s;
}

.loader-dots i:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes script-exec-ring-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes script-exec-core-pulse {
  0%,
  100% {
    transform: scale(1);
    box-shadow: 0 4px 12px rgba(91, 127, 255, 0.32);
  }
  50% {
    transform: scale(0.92);
    box-shadow: 0 2px 8px rgba(118, 75, 162, 0.28);
  }
}

@keyframes script-exec-dot-bounce {
  0%,
  60%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  30% {
    transform: translateY(-4px);
    opacity: 1;
  }
}

/* 加载层淡入淡出 */
.script-exec-fade-enter-active,
.script-exec-fade-leave-active {
  transition: opacity 0.22s ease;
}

.script-exec-fade-enter-from,
.script-exec-fade-leave-to {
  opacity: 0;
}

.script-exec-table {
  flex: 1;
  min-height: 0;
  width: 100%;
  font-size: 12px;
}

.script-exec-table :deep(.el-table__header th.el-table__cell) {
  padding: 8px 0;
  background: #e6ecfa;
}

.script-exec-table :deep(.el-table__body td.el-table__cell) {
  padding: 7px 0;
}

.script-exec-table :deep(.el-table__empty-block) {
  min-height: 360px;
}

.script-exec-table :deep(.el-table__body tr:hover > td.el-table__cell) {
  background: #f5f8ff;
}

/* 表格内容统一不换行，超出省略；悬停由主题提示框展示完整内容 */
.script-exec-table :deep(.el-table__cell .cell) {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  word-break: keep-all;
}

/* 重新执行=“是”的行：整行文字置灰、底色淡灰，表示已重新执行不可再操作 */
.script-exec-table :deep(.el-table__row.is-reexec-row > td.el-table__cell) {
  background: #fafbfd;
}

.script-exec-table :deep(.el-table__row.is-reexec-row:hover > td.el-table__cell) {
  background: #f3f5f9;
}

.script-exec-table :deep(.el-table__row.is-reexec-row) .cell,
.script-exec-table :deep(.el-table__row.is-reexec-row) .mono,
.script-exec-table :deep(.el-table__row.is-reexec-row) .script-name,
.script-exec-table :deep(.el-table__row.is-reexec-row) .time-text,
.script-exec-table :deep(.el-table__row.is-reexec-row) .operator-name {
  color: #b0b5c2;
}

/* 重新执行=“否”的行：与“否”标签同色系的淡红底色，表示可再次执行 */
.script-exec-table :deep(.el-table__row.is-reexec-no > td.el-table__cell) {
  background: #fff4f4;
}

.script-exec-table :deep(.el-table__row.is-reexec-no:hover > td.el-table__cell) {
  background: #ffeaea;
}

/* 重新执行=“执行中”的行：与执行中标签同色系的淡橙底色 */
.script-exec-table :deep(.el-table__row.is-executing-row > td.el-table__cell) {
  background: #ffeede;
}

.script-exec-table :deep(.el-table__row.is-executing-row:hover > td.el-table__cell) {
  background: #ffe4c9;
}

.cell-ellipsis {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #303133;
}

/* 任务号点击复制：悬停变主题蓝（不显示下划线），超出不换行 */
.copy-text {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: middle;
  cursor: pointer;
  transition: color 0.15s ease;
}

.copy-text:hover {
  color: #5b7fff;
}

/* 悬停提示：跟随鼠标，与页面主题一致 */
.script-exec-copy-tip {
  position: fixed;
  z-index: 4000;
  padding: 5px 10px;
  border-radius: 8px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgba(91, 127, 255, 0.35);
  pointer-events: none;
}

/* 复制结果提示：页面最顶部居中 */
.script-exec-top-toast {
  position: fixed;
  top: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5000;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 20px;
  border-radius: 10px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
  box-shadow: 0 8px 24px rgba(91, 127, 255, 0.42);
  pointer-events: none;
}

.script-exec-top-toast svg {
  flex-shrink: 0;
}

.script-exec-top-toast.is-error {
  background: linear-gradient(135deg, #f78989 0%, #f56c6c 100%);
  box-shadow: 0 8px 24px rgba(245, 108, 108, 0.4);
}

.script-exec-top-toast.is-warning {
  background: linear-gradient(135deg, #ffb347 0%, #f59e0b 100%);
  box-shadow: 0 8px 24px rgba(245, 158, 11, 0.4);
}

.script-exec-toast-enter-active,
.script-exec-toast-leave-active {
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.script-exec-toast-enter-from,
.script-exec-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -14px);
}

.script-name {
  color: #303133;
  font-weight: 500;
}

.time-text {
  font-variant-numeric: tabular-nums;
  color: #606266;
}

.status-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 42px;
  height: 22px;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  line-height: 22px;
}

.status-tag.is-success {
  background: #f0f9eb;
  color: #529b2e;
  border: 1px solid #e1f3d8;
}

.status-tag.is-fail {
  background: #fef0f0;
  color: #f56c6c;
  border: 1px solid #fde2e2;
}

.again-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 34px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 22px;
}

.again-tag.is-yes {
  background: #e4f5da;
  color: #3f8a1f;
  border: 1px solid #bfe3a8;
  font-weight: 500;
}

.again-tag.is-no {
  background: #fee0e0;
  color: #d02828;
  border: 1px solid #f7b0b0;
  font-weight: 500;
}

.again-tag.is-executing {
  /* 橙色实底 + 白字，仅保留高光扫过动效 */
  position: relative;
  padding: 0 7px;
  overflow: hidden;
  background: linear-gradient(135deg, #ffb347 0%, #f59e0b 100%);
  color: #ffffff;
  border: 1px solid #f59e0b;
  box-shadow: 0 2px 6px rgba(245, 158, 11, 0.35);
}

/* 间断扫过的高光 */
.again-tag.is-executing::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -60%;
  width: 45%;
  background: linear-gradient(100deg, transparent, rgba(255, 255, 255, 0.75), transparent);
  transform: skewX(-20deg);
  animation: script-exec-tag-shine 1.8s ease-in-out infinite;
  pointer-events: none;
}

.again-tag.is-executing .again-text {
  position: relative;
  z-index: 1;
}

@keyframes script-exec-tag-shine {
  0% {
    left: -60%;
  }
  55%,
  100% {
    left: 130%;
  }
}

.row-exec-btn.el-button {
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: 6px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.25);
  color: #fff;
  font-size: 12px;
}

.row-exec-btn.el-button:hover,
.row-exec-btn.el-button:focus {
  background: linear-gradient(135deg, #6b8aff 0%, #8558b2 100%);
  color: #fff;
}

/* 禁用态：与可用态同款蓝紫渐变主题，仅整体颜色变淡（无投影），区分可点击性 */
.row-exec-btn.el-button.is-disabled,
.row-exec-btn.el-button.is-disabled:hover,
.row-exec-btn.el-button.is-disabled:focus,
.row-exec-btn.el-button.is-disabled:active {
  border: none;
  background: linear-gradient(135deg, #b7c4ff 0%, #c2a8e0 100%);
  box-shadow: none;
  color: #fff;
  opacity: 1;
  cursor: not-allowed;
}

/* 加载态：保留主题渐变，仅略降透明度，避免与禁用态混淆 */
.row-exec-btn.el-button.is-loading,
.row-exec-btn.el-button.is-loading:hover,
.row-exec-btn.el-button.is-loading:focus {
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #fff;
  opacity: 0.78;
}

/* 参数查看按钮：与页面主题一致的蓝紫渐变 */
.row-view-btn.el-button {
  height: 26px;
  padding: 0 12px;
  border: none;
  border-radius: 6px;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 2px 6px rgba(91, 127, 255, 0.25);
  color: #ffffff;
  font-size: 12px;
}

.row-view-btn.el-button:hover,
.row-view-btn.el-button:focus {
  background: linear-gradient(135deg, #6b8aff 0%, #8558b2 100%);
  color: #ffffff;
  box-shadow: 0 4px 10px rgba(91, 127, 255, 0.38);
}

/* 执行确认弹窗内容：图标 + 标题/文案 + 按钮，主题与页面一致 */
.script-exec-confirm {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.script-exec-confirm-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  box-shadow: 0 4px 12px rgba(91, 127, 255, 0.3);
}

.script-exec-confirm-content {
  flex: 1;
  min-width: 0;
  padding-top: 2px;
}

.script-exec-confirm-title {
  font-size: 15px;
  font-weight: 700;
  color: #303133;
  line-height: 1.4;
  margin-bottom: 6px;
}

.script-exec-confirm-message {
  font-size: 13px;
  color: #606266;
  line-height: 1.65;
  word-break: break-all;
}

.script-exec-confirm-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
}

.script-exec-confirm-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.confirm-cancel-btn.el-button {
  height: 32px;
  padding: 0 16px;
  border: none;
  border-radius: 8px;
  background: #f7f8fa;
  box-shadow: inset 0 0 0 1px #e4e7ed;
  color: #606266;
  font-size: 13px;
  font-weight: 500;
}

.confirm-cancel-btn.el-button:hover,
.confirm-cancel-btn.el-button:focus {
  background: #eef1f6;
  box-shadow: inset 0 0 0 1px #d4d9e3;
  color: #303133;
}

/* 参数查看弹窗头部：标题 + 右侧复制按钮（预留关闭按钮位置） */
.script-exec-args-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding-right: 44px;
  box-sizing: border-box;
}

/* 任务参数查看：JSON 代码区（最大高度由 el-scrollbar 控制，超出滚动） */
.script-exec-args-body {
  width: 100%;
}

/* 隐藏原生滚动条，统一使用 el-scrollbar */
.script-exec-args-body :deep(.el-scrollbar__wrap) {
  scrollbar-width: none;
}

.script-exec-args-body :deep(.el-scrollbar__wrap::-webkit-scrollbar) {
  display: none;
}

/* 滚动条轨道与滑块：纵横两方向样式统一 */
.script-exec-args-body :deep(.el-scrollbar__bar) {
  border-radius: 6px;
  background: rgba(91, 127, 255, 0.08);
}

.script-exec-args-body :deep(.el-scrollbar__bar.is-vertical) {
  width: 8px;
  right: 4px;
}

.script-exec-args-body :deep(.el-scrollbar__bar.is-horizontal) {
  height: 8px;
  bottom: 4px;
  left: 4px;
}

.script-exec-args-body :deep(.el-scrollbar__thumb) {
  border-radius: 6px;
  background: linear-gradient(135deg, #8aa4ff 0%, #764ba2 100%);
  opacity: 0.6;
}

.script-exec-args-body :deep(.el-scrollbar__thumb:hover) {
  background: linear-gradient(135deg, #6b8aff 0%, #8558b2 100%);
  opacity: 0.9;
}

.script-exec-args-code {
  margin: 0;
  /* 内容宽度随最长行撑开，嵌套深时由 el-scrollbar 展示水平滚动条 */
  width: max-content;
  min-width: 100%;
  box-sizing: border-box;
  padding: 14px 16px;
  border-radius: 10px;
  background: #ffffff;
  border: 1px solid #e4e7ed;
  box-shadow: inset 0 1px 3px rgba(15, 23, 42, 0.05);
  color: #303133;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre;
}

/* ==================== 分页（位于表格卡片底部） ==================== */
.script-exec-pagination {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 8px 14px;
  border-top: 1px solid #eef1f6;
  background: #fff;
}

.pagination-tip {
  font-size: 12px;
  color: #909399;
}

.pagination-tip strong {
  color: #5b7fff;
  font-variant-numeric: tabular-nums;
}

.script-exec-pagination :deep(.el-pagination.is-background .el-pager li.is-active) {
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #fff;
}
</style>

<!-- 弹窗挂到 body、下拉面板也挂到 body：用唯一类名限定作用域 -->
<style>
/* 执行确认弹窗：沿用脚本重跑页面主题 */
.script-exec-confirm-dialog {
  --el-color-primary: #5b7fff;
  --el-color-primary-light-3: #8aa4ff;
  --el-color-primary-light-5: #b0c2ff;
  --el-color-primary-light-7: #d3ddff;
  --el-color-primary-light-8: #e4eaff;
  --el-color-primary-light-9: #f2f5ff;
  --el-color-primary-dark-2: #4a6ee0;
  max-width: 92vw;
  border-radius: 14px;
  overflow: hidden;
  padding: 0;
  box-shadow: 0 18px 48px rgba(15, 23, 42, 0.22);
}

.script-exec-confirm-dialog .el-dialog__header {
  display: none;
}

.script-exec-confirm-dialog .el-dialog__body {
  padding: 22px 24px 20px;
  background: #ffffff;
}

/* 任务参数查看模态框：沿用脚本重跑页面主题 */
.script-exec-args-dialog {
  --el-color-primary: #5b7fff;
  --el-color-primary-light-3: #8aa4ff;
  --el-color-primary-light-5: #b0c2ff;
  --el-color-primary-light-7: #d3ddff;
  --el-color-primary-light-8: #e4eaff;
  --el-color-primary-light-9: #f2f5ff;
  --el-color-primary-dark-2: #4a6ee0;
  max-width: 92vw;
  border-radius: 14px;
  overflow: hidden;
  padding: 0;
  box-shadow: 0 18px 48px rgba(15, 23, 42, 0.22);
}

.script-exec-args-dialog .el-dialog__header {
  margin: 0;
  padding: 14px 20px;
  border-bottom: 1px solid #f0f2f5;
  background: #fff;
}

.script-exec-args-dialog .el-dialog__headerbtn {
  top: 14px;
  right: 16px;
  width: 32px;
  height: 32px;
}

.script-exec-args-dialog .el-dialog__headerbtn .el-dialog__close {
  color: #909399;
}

.script-exec-args-dialog .el-dialog__headerbtn:hover .el-dialog__close {
  color: #5b7fff;
}

.script-exec-args-dialog .el-dialog__body {
  padding: 14px 20px 18px;
  background: #f7f9ff;
}

/* 下拉面板 / 日期面板挂到 body：补充主题变量与悬停样式 */
.script-exec-dropdown {
  --el-color-primary: #5b7fff;
  --el-color-primary-light-3: #8aa4ff;
  --el-color-primary-light-5: #b0c2ff;
  --el-color-primary-light-7: #d3ddff;
  --el-color-primary-light-8: #e4eaff;
  --el-color-primary-light-9: #f2f5ff;
  --el-color-primary-dark-2: #4a6ee0;
}

.script-exec-dropdown .el-select-dropdown__item.is-hovering,
.script-exec-dropdown .el-select-dropdown__item.is-selected.is-hovering {
  background: linear-gradient(135deg, #5b7fff 0%, #764ba2 100%);
  color: #ffffff;
}

.script-exec-dropdown .el-select-dropdown__item.is-selected {
  color: #4a6ee0;
}
</style>
