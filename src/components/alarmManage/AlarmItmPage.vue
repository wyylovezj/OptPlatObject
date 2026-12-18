<script setup>
/**
 * @author： 魏阳阳
 * @email： weiyangyang@cinda.com.cn
 * @desc： 告警列表界面组件：显示详细的告警信息列表
 * @date： 2025-12-08 09:45:07
 * @lastModifiedBy： 魏阳阳
 * @lastModifiedTime： 2025-12-08 09:45:07
 */
import { closeAlert, getUserGroup, searchData, creatOrder, suspendAlarm, unSuspendAlarm } from '@/api/interface.js'
import { usePermissionStore } from '@/stores/permissionStore.js'
import { convertAlarmDataToTreeOptimized } from '@/utils/treeData.js'
import { Edit, Plus, Minus, Search, Loading } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { computed, nextTick, ref, onMounted, watch, onUnmounted, h } from 'vue'
import {
  tableRef,
  loading,
  currentPage,
  selectedRows,
  selectedEventIds,
  DialogVisibleClose,
  handleOpinion,
  tableData,
  messageInstance,
  blinkTrigger,
  sortSeverity,
  handleSortChange,
  dataDictionary,
  user,
  orderModel,
  refresh,
  isFilter,
  searchQuery,
  isAggregate,
  sortRootNodes,
  debounce,
  lastScrollTop,
  startIndex,
} from '@/utils/publicData.js'
import * as XLSX from 'xlsx'

// 权限状态管理
const permissionStore = usePermissionStore()
// 每页条数：默认为10
const pageSize = ref(10)

// 聚合模式下子项每次懒加载条数
const CHILD_PAGE_SIZE = 20
// 聚合模式下已展开根节点的集合
const expandedRootIds = ref(new Set())
// 聚合模式下每个根节点已加载的子项数量：rootId -> count
const loadedChildCounts = ref({})
// 正在展开加载中的根节点集合
const loadingRootIds = ref(new Set())
// 聚合模式下选中的子项 event_id 集合（与是否展开无关）
const selectedChildIds = ref(new Set())
// 非聚合虚拟滚动模式下选中的行 event_id 集合（避免占位行干扰 el-table 全选状态）
const virtualSelectedIds = ref(new Set())
// 页面根容器引用，用于直接更新闪烁 CSS 变量（避免定时器触发整表重渲染）
const itemPageRef = ref(null)
// 表格区域容器引用，用于动态计算固定表格高度（避免切换模式时高度跳动）
const tableContainerRef = ref(null)
// 表格固定高度（px），通过 ResizeObserver 跟随容器尺寸，不随数据/列变化而跳动
const tableViewportHeight = ref(0)
let tableResizeObserver = null

const updateTableViewportHeight = () => {
  const el = tableContainerRef.value
  if (!el) return
  // 减去 .table-container 上下 padding(10px * 2)
  const height = Math.max(200, el.clientHeight - 20)
  if (height !== tableViewportHeight.value) {
    tableViewportHeight.value = height
  }
}

// 前端本地搜索（不向后端发送请求，在已获取的数据中检索）
const localSearchText = ref('')

// 清空本地搜索
const clearLocalSearch = () => {
  localSearchText.value = ''
}

// 过滤后的显示数据：在 tableData 基础上按本地搜索关键字进行模糊检索
const displayData = computed(() => {
  const keyword = localSearchText.value.trim().toLowerCase()
  if (!keyword) return tableData.value

  return tableData.value.filter(row => {
    if (row.__spacer__) return true

    if (isAggregate.value && row.hasChildren) {
      // 聚合模式：根节点自身字段匹配 或 任意子节点匹配
      const rootMatch = matchesRow(row, keyword)
      const children = row.children || row._cachedChildren || []
      const childMatch = children.some(child => matchesRow(child, keyword))
      return rootMatch || childMatch
    }

    return matchesRow(row, keyword)
  })
})

// 判断单行数据是否匹配搜索关键字
const matchesRow = (row, keyword) => {
  if (!row || row.__spacer__) return false
  const fields = [
    row.event_id, row.alarm_details, row.severity, row.state,
    row.system_name, row.category, row.object, row.ip,
    row.occurrenceTime, row.processingTime, row.source, row.alart_remarks
  ]
  return fields.some(field => field && String(field).toLowerCase().includes(keyword))
}

// 搜索文本变化时重置分页到第一页
watch(localSearchText, () => {
  currentPage.value = 1
  startIndex.value = 0
  if (!isAggregate.value) {
    clearVirtualSelection()
  }
  nextTick(() => resetTableScroll())
})

// 高亮搜索匹配文本：将关键字在文本中的匹配部分用 <mark> 标签包裹
const highlightText = (text) => {
  if (!text) return '-'
  const keyword = localSearchText.value.trim()
  if (!keyword) return String(text)
  // 转义 HTML 特殊字符防止 XSS
  const escapeHtml = (str) => str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const escapedText = escapeHtml(String(text))
  // 转义正则特殊字符
  const escapedKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`(${escapedKeyword})`, 'gi')
  return escapedText.replace(regex, '<mark class="search-highlight">$1</mark>')
}

// JS 驱动的全局同步闪烁：所有严重告警圆点绑定同一个 opacity 值，避免 CSS animation 因 DOM 重建导致闪烁不同步
const blinkOpacity = ref(1)
let blinkTimer = null
// 直接操作根容器 CSS 变量，避免每 500ms 触发 Vue 整表重新渲染
const applyBlinkOpacity = () => {
  const el = itemPageRef.value
  if (!el) return
  el.style.setProperty('--blink-opacity', String(blinkTrigger.value ? blinkOpacity.value : 1))
}
watch(blinkTrigger, applyBlinkOpacity, { flush: 'sync' })
const startBlinkTimer = () => {
  if (blinkTimer) return
  blinkTimer = setInterval(() => {
    blinkOpacity.value = blinkOpacity.value === 1 ? 0.2 : 1
    applyBlinkOpacity()
  }, 500)
}
const stopBlinkTimer = () => {
  if (blinkTimer) {
    clearInterval(blinkTimer)
    blinkTimer = null
    blinkOpacity.value = 1
  }
}
// 组件挂载时启动闪烁定时器
startBlinkTimer()

// 批量关闭功能
const batchClose = async () => {
  console.log('start', new Date().getTime())
  // 如果已有提示框在显示，先关闭它
  if (messageInstance.value) {
    // 关闭所有消息
    ElMessage.closeAll()
    // 使用setTimeout给DOM更新留出时间
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  // 检查选中的节点中是否有状态为"已关闭"的告警
  const closedRows = selectedRows.value.filter((row) => row.state === '已关闭')
  if (closedRows.length > 0) {
    // 显示警告消息
    messageInstance.value = ElMessage.warning({
      message: `选中的 ${closedRows.length} 条告警状态为"已关闭"，不允许再次关闭`,
      duration: 1000,
      offset: window.innerHeight / 2 - 20,
      onClose: () => {
        messageInstance.value = null
      },
    })
    return
  }
  if (selectedRows.value.length === 0) {
    messageInstance.value = ElMessage.warning({
      message: '请先选择要关闭的数据',
      duration: 1000,
      offset: window.innerHeight / 2 - 20,
      onClose: () => {
        messageInstance.value = null
      },
    })
    return
  }
  console.log('endtime', new Date().getTime())
  DialogVisibleClose.value = true
  // 等待模态框关闭动画完成
  await nextTick()
}

// 导出功能
const exportAlarmData = async () => {
  try {
    let exportData = []

    if (selectedRows.value.length > 0) {
      exportData = selectedRows.value
    } else {
      exportData = tableData.value
    }

    if (exportData.length === 0) {
      if (messageInstance.value) {
        ElMessage.closeAll()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      messageInstance.value = ElMessage.warning({
        message: '没有可导出的数据',
        duration: 1000,
        offset: window.innerHeight / 2 - 20,
        onClose: () => {
          messageInstance.value = null
        },
      })
      return
    }

    const excelData = exportData.map((row) => ({
      事件ID: row.event_id || '',
      告警级别: row.severity || '',
      告警状态: row.state || '',
      业务系统: row.system_name || '',
      告警分类: row.category || '',
      主机名: row.object || '',
      IP地址: row.ip || '',
      告警描述: row.alarm_details || '',
      发生时间: row.occurrenceTime || '',
      处理时间: row.processingTime || '',
      告警来源: row.source || '',
      处理意见: row.alart_remarks || '',
      处理人: row.Alarm_Handler || '',
    }))

    const worksheet = XLSX.utils.json_to_sheet(excelData)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, '告警数据')

    const now = new Date()
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
    const fileName = `告警数据_${dateStr}.xlsx`

    XLSX.writeFile(workbook, fileName)

    if (messageInstance.value) {
      ElMessage.closeAll()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    messageInstance.value = ElMessage.success({
      message: `成功导出 ${exportData.length} 条告警数据`,
      duration: 1000,
      offset: window.innerHeight / 2 - 20,
      onClose: () => {
        messageInstance.value = null
      },
    })
  } catch (error) {
    console.error('导出失败:', error)
    if (messageInstance.value) {
      ElMessage.closeAll()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    messageInstance.value = ElMessage.error({
      message: '导出失败，请稍后重试',
      duration: 1000,
      offset: window.innerHeight / 2 - 20,
      onClose: () => {
        messageInstance.value = null
      },
    })
  }
}
// 计算当前页显示的数据的索引范围
const currentPageData = computed(() => {
  // 计算当前页的起始数据的索引：索引从0开始计算
  const start = (currentPage.value - 1) * pageSize.value
  // 计算当前页的结束数据的索引
  const end = start + pageSize.value
  // 返回当前页的数据的切片
  return displayData.value.slice(start, end)
})
// 虚拟滚动相关变量
const rowHeight = 45 // 每行高度（包括边框），根据实际测量调整

// 动态计算可见行数：优先使用表格 body 可视区域高度，避免大分页时渲染全部行
const getVisibleRowCount = () => {
  const tableEl = tableRef.value?.$el
  if (tableEl) {
    const bodyWrapper = tableEl.querySelector('.el-table__body-wrapper')
    const viewportHeight = bodyWrapper?.clientHeight || tableEl.clientHeight || 540
    return Math.ceil(viewportHeight / rowHeight) + 6
  }
  const containerHeight = tableContainerRef.value?.clientHeight
  if (containerHeight && containerHeight > 0) {
    return Math.ceil(containerHeight / rowHeight) + 6
  }
  return 18 // 默认值（兼容 DOM 未就绪时）
}

// 计算需要渲染的数据片段（仅用于非聚合模式）
const virtualData = computed(() => {
  // 计算当前页的起始数据的索引：索引从0开始计算
  const start = (currentPage.value - 1) * pageSize.value
  // 计算当前页的结束数据的索引
  const end = start + pageSize.value

  // 当 pageSize <= 10 时，渲染所有数据（不启用虚拟滚动）
  if (pageSize.value <= 10) {
    return displayData.value.slice(start, end)
  }

  // 当 pageSize > 10 时，启用虚拟滚动，只渲染可视区域 + 缓冲行数
  // startIndex.value 表示当前可视区域的起始索引（相对于当前页）
  const visibleCount = getVisibleRowCount()
  const renderStart = start + startIndex.value
  const renderEnd = Math.min(renderStart + visibleCount, end)

  return displayData.value.slice(renderStart, renderEnd)
})

// 计算带空白行的虚拟数据（用于保持滚动条高度）
const virtualDataWithSpacers = computed(() => {
  if (!isAggregate.value && pageSize.value > 10) {
    const result = []

    // 添加前置空白行
    if (startIndex.value > 0) {
      result.push({ __spacer__: true, __height__: startIndex.value * rowHeight })
    }

    // 添加实际数据
    result.push(...virtualData.value)

    // 添加后置空白行
    const start = (currentPage.value - 1) * pageSize.value
    const totalRows = Math.max(0, Math.min(pageSize.value, displayData.value.length - start))
    const renderedRows = virtualData.value.length
    const remainingRows = totalRows - startIndex.value - renderedRows

    if (remainingRows > 0) {
      result.push({ __spacer__: true, __height__: remainingRows * rowHeight })
    }

    return result
  }
  return virtualData.value
})

// 重置表格滚动位置：兼容外层滚动容器和表格内部滚动条
const resetTableScroll = () => {
  startIndex.value = 0
  lastScrollTop.value = 0
  if (tableRef.value && typeof tableRef.value.setScrollTop === 'function') {
    tableRef.value.setScrollTop(0)
  }
  const tableEl = tableRef.value?.$el
  const innerWrap = tableEl?.querySelector?.('.el-table__body-wrapper .el-scrollbar__wrap')
  if (innerWrap) innerWrap.scrollTop = 0
  if (tableContainerRef.value) {
    tableContainerRef.value.scrollTop = 0
  }
}

// ==================== 聚合模式：根节点 + 展开子项面板（内部独立滚动、增量懒加载、独立选择） ====================

// 获取根节点缓存的全部子项
const getCachedChildren = (root) => {
  if (!root) return []
  if (Array.isArray(root._cachedChildren)) return root._cachedChildren
  if (Array.isArray(root.children)) return root.children
  return []
}

// 根据 event_id 查找根节点原始数据
const findRootById = (rootId) => {
  return tableData.value.find((node) => node.event_id === rootId)
}

// 聚合模式表格只渲染根节点，子项在展开面板内渲染
const displayTableData = computed(() => {
  if (isAggregate.value) {
    // 仅渲染真正的聚合根节点：避免切换聚合模式瞬间（新数据尚未返回时）
    // 把非聚合的平铺告警当作聚合根一次性渲染几百行导致页面卡死
    return currentPageData.value.filter((row) => row && row.isHostNode)
  }
  return pageSize.value > 10 ? virtualDataWithSpacers.value : virtualData.value
})

// 获取根节点已加载的子项（默认 20 条，滚动继续增量加载）
const getLoadedChildren = (root) => {
  if (!root) return []
  const children = getCachedChildren(root)
  const count = Math.min(loadedChildCounts.value[root.event_id] ?? CHILD_PAGE_SIZE, children.length)
  return children.slice(0, count)
}

const getTotalChildCount = (root) => getCachedChildren(root).length

// 展开面板 el-scrollbar 实例登记表（按根节点 event_id）
const childrenScrollbarRefs = new Map()
const registerChildrenScrollbar = (rootId, el) => {
  if (el) childrenScrollbarRefs.set(rootId, el)
  else childrenScrollbarRefs.delete(rootId)
}

// 展开面板内部滚动到底部时，仅加载当前根节点的下一批子项
const handleChildrenScroll = (event, rootId) => {
  const scrollbar = childrenScrollbarRefs.get(rootId)
  const wrap = scrollbar?.wrapRef?.value ?? scrollbar?.wrapRef
  const el = wrap || event?.target
  if (!el) return
  if (el.scrollHeight - el.scrollTop - el.clientHeight <= 30) {
    loadMoreChildren(rootId)
  }
}

// 表格行类名
const getTableRowClassName = ({ row }) => {
  if (!row) return ''
  if (row.__spacer__) return 'spacer-row'
  if (isAggregate.value) {
    return `aggregate-root-row ${getRowClassName({ row })}`
  }
  return getRowClassName({ row })
}

// 表格行样式
const getTableRowStyle = ({ row }) => {
  if (row.__spacer__) return { height: row.__height__ + 'px', padding: 0 }
  return { height: '45px' }
}

const isRootLoading = (rootId) => loadingRootIds.value.has(rootId)

// 继续加载某个根节点的下一批子项
const loadMoreChildren = (rootId) => {
  if (!isAggregate.value) return
  const root = findRootById(rootId)
  if (!root) return
  const total = getCachedChildren(root).length
  const current = loadedChildCounts.value[rootId] ?? CHILD_PAGE_SIZE
  if (current >= total) return
  // 数据已在内存，直接追加下一批，避免人工延迟造成卡顿感
  const nextCount = Math.min(current + CHILD_PAGE_SIZE, total)
  loadedChildCounts.value = { ...loadedChildCounts.value, [rootId]: nextCount }
}



// ==================== 聚合模式选择（与展开状态解耦） ====================

const isChildSelected = (eventId) => selectedChildIds.value.has(eventId)

const getSelectedChildCount = (root) => {
  let count = 0
  const selected = selectedChildIds.value
  getCachedChildren(root).forEach((child) => {
    if (selected.has(child.event_id)) count++
  })
  return count
}

// 根节点是否全选（需检查全部子项，不受已加载/展开数量限制）
const isRootChecked = (rootOrId) => {
  const root = typeof rootOrId === 'string' ? findRootById(rootOrId) : rootOrId
  const children = getCachedChildren(root)
  if (children.length === 0) return false
  return children.every((child) => selectedChildIds.value.has(child.event_id))
}

// 根节点是否半选
const isRootIndeterminate = (rootOrId) => {
  const root = typeof rootOrId === 'string' ? findRootById(rootOrId) : rootOrId
  const children = getCachedChildren(root)
  if (children.length === 0) return false
  const selectedCount = getSelectedChildCount(root)
  return selectedCount > 0 && selectedCount < children.length
}

// 同步 selectedRows（供批量关闭/导出等复用）
const syncSelectedRowsFromIds = () => {
  if (!isAggregate.value) return
  if (selectedChildIds.value.size === 0) {
    selectedRows.value = []
    return
  }
  const nodeMap = new Map()
  tableData.value.forEach((root) => {
    getCachedChildren(root).forEach((child) => nodeMap.set(child.event_id, child))
  })
  const rows = []
  selectedChildIds.value.forEach((eventId) => {
    const row = nodeMap.get(eventId)
    if (row) rows.push(row)
  })
  selectedRows.value = rows
}

watch(selectedChildIds, () => {
  syncSelectedRowsFromIds()
})

// 数据刷新/重新加载后，清理已不存在的选中项并同步 selectedRows，同时恢复展开面板
watch(tableData, async () => {
  if (!isAggregate.value) {
    // 非聚合虚拟滚动模式：数据变化后清理已不存在的选中项并同步 selectedRows
    if (virtualSelectedIds.value.size > 0) {
      const existingIds = new Set(tableData.value.map((row) => row.event_id))
      const next = new Set()
      virtualSelectedIds.value.forEach((id) => {
        if (existingIds.has(id)) next.add(id)
      })
      if (next.size !== virtualSelectedIds.value.size) {
        virtualSelectedIds.value = next
      } else {
        syncVirtualSelectedRowsFromIds()
      }
    }
    // 非聚合模式下数据刷新（搜索/刷新/关闭）后重置表格滚动位置，避免停留在旧位置显示空白
    await nextTick()
    resetTableScroll()
    return
  }
  if (selectedChildIds.value.size > 0) {
    const existingIds = new Set()
    tableData.value.forEach((root) => {
      getCachedChildren(root).forEach((child) => existingIds.add(child.event_id))
    })
    const next = new Set()
    selectedChildIds.value.forEach((id) => {
      if (existingIds.has(id)) next.add(id)
    })
    if (next.size !== selectedChildIds.value.size) {
      selectedChildIds.value = next
    } else {
      syncSelectedRowsFromIds()
    }
  } else {
    selectedRows.value = []
  }
  // 数据替换后恢复已展开节点的展开状态
  await nextTick()
  expandedRootIds.value.forEach((rootId) => {
    const root = findRootById(rootId)
    if (root && tableRef.value) {
      tableRef.value.toggleRowExpansion(root, true)
    }
  })
})

const applySelectedChildIds = (nextSet) => {
  selectedChildIds.value = nextSet
  // 同步更新，保证批量关闭/导出立即拿到最新选中数据
  syncSelectedRowsFromIds()
}

const clearAggregateSelection = () => {
  if (selectedChildIds.value.size > 0) {
    selectedChildIds.value = new Set()
  }
  if (isAggregate.value) selectedRows.value = []
}

// 根节点勾选/取消：作用于该根节点下全部子项（包括未展开、未加载的子项）
const toggleRootSelection = (row, checked) => {
  const root = findRootById(row.event_id) || row
  const children = getCachedChildren(root)
  const next = new Set(selectedChildIds.value)
  const shouldSelect = typeof checked === 'boolean' ? checked : !isRootChecked(root)
  children.forEach((child) => {
    if (shouldSelect) next.add(child.event_id)
    else next.delete(child.event_id)
  })
  applySelectedChildIds(next)
}

// 子项勾选/取消
const toggleChildSelection = (row, checked) => {
  const next = new Set(selectedChildIds.value)
  const shouldSelect = typeof checked === 'boolean' ? checked : !next.has(row.event_id)
  if (shouldSelect) next.add(row.event_id)
  else next.delete(row.event_id)
  applySelectedChildIds(next)
}

// 获取当前页全部子项 event_id
const getCurrentPageChildIds = () => {
  const ids = []
  currentPageData.value.forEach((root) => {
    if (!root || root.__spacer__) return
    getCachedChildren(root).forEach((child) => ids.push(child.event_id))
  })
  return ids
}

// 当前页子项全选状态
const isPageAllSelected = computed(() => {
  if (!isAggregate.value) return false
  const ids = getCurrentPageChildIds()
  if (ids.length === 0) return false
  const selected = selectedChildIds.value
  return ids.every((id) => selected.has(id))
})

const isPageIndeterminate = computed(() => {
  if (!isAggregate.value) return false
  const ids = getCurrentPageChildIds()
  if (ids.length === 0) return false
  const selected = selectedChildIds.value
  let count = 0
  ids.forEach((id) => {
    if (selected.has(id)) count++
  })
  return count > 0 && count < ids.length
})

// 表头/工具栏全选（仅当前页，覆盖已折叠与未加载的子项）
const toggleSelectAllAggregate = async () => {
  const ids = getCurrentPageChildIds()
  if (ids.length === 0) return
  const next = new Set(selectedChildIds.value)
  if (isPageAllSelected.value) {
    ids.forEach((id) => next.delete(id))
  } else {
    ids.forEach((id) => next.add(id))
  }
  applySelectedChildIds(next)
}

// 聚合模式反选：翻转当前页全部子项的选中状态
const reverseSelectionAggregate = () => {
  const ids = getCurrentPageChildIds()
  if (ids.length === 0) return
  const next = new Set(selectedChildIds.value)
  ids.forEach((id) => {
    if (next.has(id)) next.delete(id)
    else next.add(id)
  })
  applySelectedChildIds(next)
}

// ==================== 非聚合虚拟滚动模式选择（pageSize > 10） ====================

const isVirtualRowSelected = (eventId) => virtualSelectedIds.value.has(eventId)

const syncVirtualSelectedRowsFromIds = () => {
  if (isAggregate.value) return
  if (virtualSelectedIds.value.size === 0) {
    selectedRows.value = []
    return
  }
  const rowMap = new Map()
  tableData.value.forEach((row) => {
    if (row && row.event_id !== undefined && row.event_id !== null) {
      rowMap.set(row.event_id, row)
    }
  })
  const rows = []
  virtualSelectedIds.value.forEach((eventId) => {
    const row = rowMap.get(eventId)
    if (row) rows.push(row)
  })
  selectedRows.value = rows
}

watch(virtualSelectedIds, () => {
  syncVirtualSelectedRowsFromIds()
})

const applyVirtualSelectedIds = (nextSet) => {
  virtualSelectedIds.value = nextSet
  syncVirtualSelectedRowsFromIds()
}

const clearVirtualSelection = () => {
  if (virtualSelectedIds.value.size > 0) {
    virtualSelectedIds.value = new Set()
  }
  if (!isAggregate.value) selectedRows.value = []
}

const toggleVirtualRowSelection = (row, checked) => {
  const next = new Set(virtualSelectedIds.value)
  const shouldSelect = typeof checked === 'boolean' ? checked : !next.has(row.event_id)
  if (shouldSelect) next.add(row.event_id)
  else next.delete(row.event_id)
  applyVirtualSelectedIds(next)
}

const getCurrentPageIds = () => {
  const ids = []
  currentPageData.value.forEach((row) => {
    if (!row || row.__spacer__) return
    if (row.event_id !== undefined && row.event_id !== null) ids.push(row.event_id)
  })
  return ids
}

const isVirtualPageAllSelected = computed(() => {
  if (isAggregate.value) return false
  const ids = getCurrentPageIds()
  if (ids.length === 0) return false
  const selected = virtualSelectedIds.value
  return ids.every((id) => selected.has(id))
})

const isVirtualPageIndeterminate = computed(() => {
  if (isAggregate.value) return false
  const ids = getCurrentPageIds()
  if (ids.length === 0) return false
  const selected = virtualSelectedIds.value
  let count = 0
  ids.forEach((id) => {
    if (selected.has(id)) count++
  })
  return count > 0 && count < ids.length
})

const toggleSelectAllVirtual = () => {
  const ids = getCurrentPageIds()
  if (ids.length === 0) return
  if (isVirtualPageAllSelected.value) {
    applyVirtualSelectedIds(new Set())
  } else {
    applyVirtualSelectedIds(new Set(ids))
  }
}

const reverseSelectionVirtual = () => {
  const ids = getCurrentPageIds()
  if (ids.length === 0) return
  const next = new Set(virtualSelectedIds.value)
  ids.forEach((id) => {
    if (next.has(id)) next.delete(id)
    else next.add(id)
  })
  applyVirtualSelectedIds(next)
}

// 处理表格滚动事件（同时兼容外层容器原生事件和 el-table 内部滚动事件）
const handleTableScroll = (event) => {
  if (!isAggregate.value && pageSize.value > 10) {
    // 外层容器为原生事件（event.target.scrollTop），el-table 内部滚动为自定义对象（{scrollTop}）
    const scrollTop = event?.target ? event.target.scrollTop ?? 0 : event?.scrollTop ?? 0

    // 计算新的起始索引（相对于当前页的偏移量）
    const newIndex = Math.floor(scrollTop / rowHeight)

    // 计算最大允许的起始索引（确保不会超出范围）
    const visibleCount = getVisibleRowCount()
    const currentPageRows = Math.max(0, Math.min(pageSize.value, displayData.value.length - (currentPage.value - 1) * pageSize.value))
    const maxStartIndex = Math.max(0, currentPageRows - visibleCount)

    // 限制起始索引在合理范围内
    const clampedIndex = Math.max(0, Math.min(newIndex, maxStartIndex))

    // 只有当索引发生变化时才更新
    if (clampedIndex !== startIndex.value) {
      startIndex.value = clampedIndex

      // 关键修改：在数据更新前关闭闪烁，更新后再开启，确保同步
      blinkTrigger.value = false
      nextTick(() => {
        blinkTrigger.value = true
      })
    }
  }
}

// 预构建行号索引，避免每行渲染时对全量数据做 findIndex（大分页下性能更好）
const rowIndexMap = computed(() => {
  const map = new Map()
  displayData.value.forEach((item, idx) => {
    if (item && item.event_id !== undefined && item.event_id !== null) {
      map.set(item.event_id, idx + 1)
    }
  })
  return map
})

// 获取真实行索引（用于序号显示）
const getRealRowIndex = (row) => {
  if (!row || row.__spacer__) return ''
  const index = rowIndexMap.value.get(row.event_id)
  return index ?? ''
}

/**
 * 初始化表格数据：获取当前查询参数下的告警列表数据，此时数据还未渲染到表格，仅仅是保存在数组中，后续将通过currentPage计算属性进行分页处理
 * @returns {Promise<void>}
 */

const initTableData = async () => {
  try {
    // 获取所有数据
    const allData = await searchData(searchQuery.value)
    // 对所有数据进行排序
    const sortedData = allData.sort(sortSeverity)

    if (isAggregate.value) {
      // 聚合模式：转换为树形数据
      tableData.value = convertAlarmDataToTreeOptimized(sortedData)
      // 对根节点进行排序（按照级别和发生时间）
      sortRootNodes(tableData.value)
      // // 如果不是懒加载模式，对子节点进行排序
      // tableData.value.forEach(rootNode => {
      //   if (rootNode.children && rootNode.children.length > 0) {
      //     rootNode.children.sort((a, b) => (a.index || 0) - (b.index || 0))
      //   }
      // })
    } else {
      // 非聚合模式：使用原始数据
      tableData.value = sortedData
      // 关键修改：在数据更新前关闭闪烁，更新后再开启，确保同步
      blinkTrigger.value = false
      nextTick(() => {
        blinkTrigger.value = true
      })
    }
  } catch (error) {
    // 如果存在消息实例，先关闭所有消息
    if (messageInstance.value) {
      // 关闭所有显示的消息
      ElMessage.closeAll()
      // 等待消息关闭动画完成，使用Promise确保时序
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 显示错误提示消息
    messageInstance.value = ElMessage.error({
      message: error.message, // 错误信息内容
      duration: 1000, // 显示持续时间(毫秒)
      offset: window.innerHeight / 2 - 20, // 垂直偏移量，使消息垂直居中
      onClose: () => {
        // 消息关闭时的回调
        messageInstance.value = null // 清空消息实例引用
      },
    })
  }
}

// 等待表格完成 DOM 更新与列宽/布局重算（避免遮罩提前消失看到列宽跳变）
const waitForTableLayout = async () => {
  await nextTick()
  tableRef.value?.doLayout?.()
  await nextTick()
  if (typeof requestAnimationFrame !== 'undefined') {
    await new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve())
      })
    })
  } else {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  tableRef.value?.doLayout?.()
}

// 监听 isAggregate 变化，自动重新加载数据
watch(isAggregate, async (newVal, oldVal) => {
  if (newVal === oldVal) return
  globalLoading.value = true
  // 遮罩至少展示一小段时间，避免数据返回过快时一闪而过
  const minShowTime = new Promise((resolve) => setTimeout(resolve, 120))
  try {
    // 清空当前选择行
    clearAggregateSelection()
    clearVirtualSelection()
    selectedRows.value = []
    tableRef.value?.clearSelection()
    // 清除展开状态
    clearExpandStates()
    await initTableData()
    // 重置到第一页
    currentPage.value = 1
    // 重置滚动位置，避免切换模式后停留在旧滚动位置
    resetTableScroll()

    // 等待 DOM 更新、列宽/表格布局完全重算、两帧渲染稳定后再隐藏遮罩
    await waitForTableLayout()
    resetTableScroll()
    await syncExpandStates()
    await waitForTableLayout()
    resetTableScroll()

    await minShowTime
  } catch (error) {
    console.error('聚合模式切换失败:', error)
  } finally {
    globalLoading.value = false
  }
})
// 创建全局加载状态
const globalLoading = ref(false)

// 清除所有展开状态
const clearExpandStates = () => {
  // 收起表格中已展开的根节点
  if (tableRef.value) {
    expandedRootIds.value.forEach((rootId) => {
      const root = tableData.value.find((node) => node.event_id === rootId)
      if (root) tableRef.value.toggleRowExpansion(root, false)
    })
  }
  expandedRootIds.value = new Set()
  loadedChildCounts.value = {}
  loadingRootIds.value = new Set()
  blinkTrigger.value = false
}

// 同步展开状态
const syncExpandStates = async () => {
  await nextTick()
  blinkTrigger.value = true
}

onMounted(async () => {
  // 初始化固定表格高度并监听容器尺寸变化，保证切换模式时表格高度稳定
  await nextTick()
  updateTableViewportHeight()
  if (typeof ResizeObserver !== 'undefined' && tableContainerRef.value) {
    tableResizeObserver = new ResizeObserver(() => {
      updateTableViewportHeight()
    })
    tableResizeObserver.observe(tableContainerRef.value)
  }
  // 在模版挂载前初始化表格数据，当模版挂载时数据就已经准备好
  await initTableData()

  if (sessionStorage.getItem('user')) {
    user.value = sessionStorage.getItem('user')
    orderModel.value.createUser = user.value
  }
})
// 优化的根节点处理函数
const handleOptimizedParentSelection = (parentRow, isSelected) => {
  if (!isAggregate.value) return

  let childNodes = []
  if (parentRow.children && parentRow.children.length > 0) {
    childNodes = parentRow.children
  } else if (parentRow._cachedChildren) {
    childNodes = parentRow._cachedChildren
  }

  console.log(`优化处理父节点 ${parentRow.event_id}: ${isSelected ? '选中' : '取消'} ${childNodes.length} 个子节点`)

  if (childNodes.length === 0) return

  // 准备批量操作
  const operations = []

  if (isSelected) {
    // 选中父节点 -> 批量选中所有子节点
    childNodes.forEach((child) => {
      operations.push({ action: 'select', node: child })
    })
  } else {
    // 取消父节点 -> 批量取消所有子节点
    childNodes.forEach((child) => {
      operations.push({ action: 'deselect', node: child })
    })
  }

  // 执行批量操作
  batchUpdateSelection(operations)
}

// 全选功能函数
const handleSelectAll = async () => {
  if (!isAggregate.value) {
    // 非聚合模式统一使用独立选择逻辑（避免虚拟占位行与原生多选列混合导致全选状态异常）
    toggleSelectAllVirtual()
    return
  }
  // 聚合模式：直接对当前页根节点下的全部子项做全选/取消（无需展开）
  await toggleSelectAllAggregate()
}

// 反选功能函数
const handleReverseSelection = async () => {
  // 非聚合模式
  if (!isAggregate.value) {
    reverseSelectionVirtual()
    return
  }
  // 聚合模式：翻转当前页全部子项的选中状态（无需展开）
  reverseSelectionAggregate()
}

// 每页条数：默认为10
// const pageSize = ref(10)

// 数组：每页可选显示行数
const pageSizeOptions = [10, 20, 50, 100, 500]

/**
 * 处理每页条数变化
 * @param size - 每页条数
 */
const handleSizeChange = (size) => {
  console.log('start', new Date().getTime())
  // 将响应式变量blinkTrigger的值设置为false，用于关闭闪烁效果
  blinkTrigger.value = false

  // 将响应式变量pageSize的值更新为新的每页显示数量并重置到第一页
  pageSize.value = size
  currentPage.value = 1
  if (!isAggregate.value) {
    clearVirtualSelection()
  }
  tableRef.value?.clearSelection()
  // 重置虚拟滚动状态与滚动容器位置
  resetTableScroll()
  // 等待DOM更新完成
  nextTick(() => {
    resetTableScroll()
    // 将响应式变量blinkTrigger的值设置为true，用于重启闪烁效果，同步闪烁效果
    blinkTrigger.value = true
  })
}

/**
 * 处理页码变化
 * @param page - 分页组件的当前页码
 */
const handleCurrentChange = (page) => {
  // page是分页组件current-change事件传递的参数，表示当前页码
  // 将响应式变量currentPage的值更新为新的页码，currentPage绑定到分页组件的当前页码属性
  currentPage.value = page
  if (!isAggregate.value) {
    clearVirtualSelection()
  }
  // 重置虚拟滚动状态与滚动容器位置（else 外层容器仍停留在旧位置导致显示空白）
  resetTableScroll()
  nextTick(() => {
    resetTableScroll()
  })
}

/**
 * 处理选择变化事件,用于多行关闭时获取当前选中行
 * @param selection - 当前选中行的数组
 */
const handleSelectionChange = debounce((selection) => {
  // 聚合/非聚合均使用自定义选择逻辑，忽略表格内部选择事件
  if (!isAggregate.value) return
  if (isAggregate.value) return
  // 防止在同步过程中触发额外的处理
  if (isSyncingSelection) {
    console.log('跳过选择变更处理，正在同步中...')
    return
  }
  // 如果是刚处理完行选择，跳过这次同步（避免与 handleRowSelect 冲突）
  if (isRowSelectProcessing) {
    console.log('跳过选择变更处理，正在处理行选择...')
    return
  }
  // selection是表格组件selection-change事件传递的参数，表示当前选中行的数组
  // 将响应式变量selectedRows的值更新为新的选中行数组，selectedRows绑定到表格组件的选中行属性
  selectedRows.value = selection
  console.log(
    '选择变更:',
    selection.map((row) => row.event_id),
  )
  // 在聚合模式下处理父子节点联动
  if (isAggregate.value) {
    // 延迟执行父子节点同步
    setTimeout(() => {
      syncParentChildSelection()
    }, 100)
  }
}, 100)
// 新增：标记是否正在处理行选择事件
let isRowSelectProcessing = false
// 新增：自定义行选择处理函数
const handleRowSelect = (selection, row) => {
  // 聚合/非聚合均使用自定义选择逻辑，忽略表格内部选择事件
  if (!isAggregate.value) return
  if (isAggregate.value) return
  console.log('行选择事件:', row.event_id, row.hasChildren)
  console.log('行选择事件:', selectedEventIds.value)
  // 设置处理中标志，防止 handleSelectionChange 干扰
  isRowSelectProcessing = true
  // 将响应式变量selectedRows的值更新为新的选中行数组，selectedRows绑定到表格组件的选中行属性
  selectedRows.value = selection

  try {
    // 更新全局选中状态
    // selectedRows.value = selection
    // 在聚合模式下，如果是根节点被选中，需要特殊处理
    if (isAggregate.value) {
      if (row.hasChildren) {
        // 父节点选择处理
        const isSelected = selection.includes(row)
        // 使用优化的处理函数
        handleOptimizedParentSelection(row, isSelected)
      } else {
        // // 子节点选择处理 - 独立处理
        // handleChildNodeSelection(selection, row)
        // 子节点处理保持原有逻辑
        setTimeout(() => {
          if (!isSyncingSelection) {
            updateParentNodeState(row)
          }
        }, 10)
      }
    }
    console.log('行选择事件结束:', selectedEventIds.value)
    console.log('行选择事件结束:selectedRows', selectedRows.value)
  } finally {
    // 延迟释放标志位，让 handleSelectionChange 能够正常更新 selectedRows
    setTimeout(() => {
      isRowSelectProcessing = false
      console.log('行选择处理完成，解锁 handleSelectionChange')
    }, 50)
  }
}
// 新增：处理父节点取消选择的函数
// const handleParentNodeDeselection = (deselectedParent) => {
//   if (!isAggregate.value) return
//
//   console.log('处理父节点取消选择:', deselectedParent.event_id)
//
//   let childNodes = []
//   if (deselectedParent.children && deselectedParent.children.length > 0) {
//     childNodes = deselectedParent.children
//   } else if (deselectedParent._cachedChildren) {
//     childNodes = deselectedParent._cachedChildren
//   }
//
//   console.log(`取消父节点 ${deselectedParent.event_id} 的 ${childNodes.length} 个子节点选择`)
//
//   // 取消所有子节点的选择
//   childNodes.forEach(child => {
//     console.log('取消子节点选择:', child.event_id)
//     tableRef.value?.toggleRowSelection(child, false)
//   })
// }
/**
 * 处理表头全选框点击事件（已全部改用自定义多选列，此处保留空实现避免历史引用）
 */
const handleSelectAllHeader = () => {}
// 辅助函数：根据子节点ID找到父节点
const findParentNode = (childEventId) => {
  for (const node of tableData.value) {
    if (node.hasChildren) {
      // 检查已加载的子节点
      if (node.children && node.children.some((child) => child.event_id === childEventId)) {
        return node
      }
      // 检查缓存的子节点
      if (node._cachedChildren && node._cachedChildren.some((child) => child.event_id === childEventId)) {
        return node
      }
    }
  }
  return null
}
/**
 * 使用 nextTick 确保 DOM 更新完成后再执行行选择操作，配合reserve-selection，实现在数据刷新后之前选中的行仍然选中
 * 这个代码块主要用于在表格数据加载后，根据已选中的行 ID 自动勾选对应的表格行
 */
nextTick(() => {
  // 聚合模式使用自定义选择逻辑，这里仅处理非聚合模式
  if (!isAggregate.value && selectedRows.value.length > 0) {
    // 遍历所有选中的行
    // 遍历所有选中的行
    selectedRows.value.forEach((row) => {
      // 在表格数据中查找与当前选中行 event_id 相匹配的数据项
      const found = tableData.value.find((item) => item.event_id === row.event_id)
      // 如果找到匹配的数据项
      if (found) {
        // 使用表格引用 toggleRowSelection 方法勾选对应的行
        // 可选链操作符 (?.) 确保在 tableRef.value 不为 null 或 undefined 时才执行方法
        tableRef.value?.toggleRowSelection(found, true)
      }
    })
  }
})

// 《查看》按钮弹出的模态框的显示标识符
const dialogVisibleView = ref(false)

// 《查看》按钮弹出的模态框中当前表格行数据的变量
const currentRow = ref({})

// 《触发工单》按钮弹出的模态框的显示标识符
const dialogVisibleOrder = ref(false)

/**
 * 表格《告警级别》列自定义内容：根据问题严重程度获取对应的颜色代码
 * @param severity - 问题的严重程度，可选值为："严重"、"重要"、"一般"
 * @returns {*|string}- 返回对应的十六进制颜色代码，如果输入不匹配则返回默认颜色
 *
 */
const getSeverityColor = (severity) => {
  // 定义严重程度与颜色的映射关系（与HTML样例保持一致）
  const colorMap = {
    严重: '#dc2626', // 红色，表示最高优先级
    重要: '#ea580c', // 橙色，表示中等优先级
    一般: '#f59e0b', // 黄色，表示较低优先级
    普通: '#6cbc45', // 绿色，表示普通级别（与搜索框一致）
  }
  // 返回匹配的颜色代码，如果没有匹配则返回默认灰色
  return colorMap[severity] || '#6b7280'
}

/**
 * 获取告警级别的背景色
 * @param severity - 告警级别
 * @returns {string} - 背景色
 */
const getSeverityBgColor = (severity) => {
  const bgColorMap = {
    严重: '#fef2f2',
    重要: '#fff7ed',
    一般: '#fffbeb',
    普通: '#f0fdf4',
  }
  return bgColorMap[severity] || '#f9fafb'
}

/**
 * 获取告警级别的边框色
 * @param severity - 告警级别
 * @returns {string} - 边框色
 */
const getSeverityBorderColor = (severity) => {
  const borderColorMap = {
    严重: '#fecaca',
    重要: '#fed7aa',
    一般: '#fde68a',
    普通: '#bbf7d0',
  }
  return borderColorMap[severity] || '#e5e7eb'
}

/**
 * 获取告警级别的文字颜色
 * @param severity - 告警级别
 * @returns {string} - 文字颜色
 */
const getSeverityTextColor = (severity) => {
  const textColorMap = {
    严重: '#dc2626',
    重要: '#9a3412',
    一般: '#b45309',
    普通: '#16a34a',
  }
  return textColorMap[severity] || '#6b7280'
}

/**
 * 表格《告警状态》列自定义内容：根据问题严重程度获取对应的颜色代码
 * @param {string} state - 状态值
 * @returns {string} - 对应的CSS类名
 */
const getStateClass = (state) => {
  const classMap = {
    未处理: 'status-unprocessed',
    已分派: 'status-assigned',
    已挂起: 'status-suspended',
    已关闭: 'status-closed',
  }
  return classMap[state] || 'status-default'
}

/**
 * 表格《告警状态》列el-tag类型映射
 * @param {string} state - 状态值
 * @returns {string} - 对应的el-tag type
 */
const getStateType = (state) => {
  const typeMap = {
    未处理: '',
    已分派: 'warning',
    已挂起: 'danger',
    已关闭: 'success',
  }
  return typeMap[state] || ''
}

/**
 * 获取表格行的类名，根据告警级别添加不同的样式类
 * @param {Object} row - 行数据对象
 * @returns {string} - CSS类名
 */
const getRowClassName = ({ row }) => {
  if (!row || !row.severity) return ''

  // 根据告警级别返回对应的类名（与HTML样例保持一致）
  const levelClassMap = {
    严重: 'row-critical',
    重要: 'row-major',
    一般: 'row-warning',
    普通: 'row-info',
  }

  return levelClassMap[row.severity] || ''
}

/**
 * 表格中《操作》中查看按钮回调函数
 * @param row - 要查看的行数据对象，包含需要展示的详细信息
 */
const handleView = (row) => {
  // row 为表格列传入的当前行变量
  // 将当前选中的行数据保存到响应式变量中
  // 这些数据将被用于查看对话框的内容展示
  currentRow.value = row
  console.log('查看当前行数据：', row)
  // 打开查看对话框
  dialogVisibleView.value = true
}

/**
 * 表格中《操作》中关闭列按钮回调函数
 * 根据是否有选中的行数据，执行不同的关闭逻辑：
 * 1. 如果有选中的行数据，显示提示消息
 * 2. 如果没有选中的行数据，打开关闭确认模态框
 * @param row - 要关闭的行数据对象
 * @returns {Promise<void>}
 */
const handleClose = async (row) => {
  // 检查是否有选中的行数据
  if (selectedRows.value.length > 0) {
    // 如果存在消息实例，先关闭所有消息
    if (messageInstance.value) {
      // 关闭所有显示的消息
      ElMessage.closeAll()
      // 等待消息关闭动画完成，使用Promise确保时序
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 显示警告消息，提示用户使用批量关闭
    messageInstance.value = ElMessage.warning({
      message: '已勾选数据，请点击批量关闭', // 提示内容
      duration: 1000, // 显示持续时间(毫秒)
      offset: window.innerHeight / 2 - 20, // 垂直偏移量，使消息垂直居中
      onClose: () => {
        // 消息关闭时的回调
        messageInstance.value = null // 清空消息实例引用
      },
    })
    return // 终止函数执行，不打开关闭确认模态框
  }
  // 如果没有选中的行数据，执行以下逻辑：
  // 将当前行数据保存在currentRow中，用于关闭确认模态框中显示
  currentRow.value = row
  // 打开关闭确认模态框
  DialogVisibleClose.value = true
}

/**
 * 表格中《操作》中挂起列按钮回调函数
 * @param row - 要挂起的行数据对象
 * @returns {Promise<void>}
 */
const suspend = async (row) => {
  // 检查是否有选中的行数据
  if (selectedRows.value.length > 0) {
    // 如果存在消息实例，先关闭所有消息
    if (messageInstance.value) {
      // 关闭所有显示的消息
      ElMessage.closeAll()
      // 等待消息关闭动画完成，使用Promise确保时序
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 显示警告消息，提示用户使用批量关闭
    messageInstance.value = ElMessage.warning({
      message: '已勾选数据，请先取消勾选', // 提示内容
      duration: 1000, // 显示持续时间(毫秒)
      offset: window.innerHeight / 2 - 20, // 垂直偏移量，使消息垂直居中
      onClose: () => {
        // 消息关闭时的回调
        messageInstance.value = null // 清空消息实例引用
      },
    })
    return // 终止函数执行，不打开关闭确认模态框
  }
  // 如果没有选中的行数据，执行以下逻辑：
  // 将当前行数据保存在currentRow中，用于关闭确认模态框中显示
  currentRow.value = row
  // 单行挂起时将当前行加入到接口保存要关闭的event_id的selectedRows数组中
  // 多行挂起时直接通过表格的selected属性获取选中行。
  if (selectedRows.value.length === 0) {
    selectedRows.value.push(currentRow.value)
  }
  // 获取工单ID
  const isSuspended = row.state === '已挂起'
  const messageText = isSuspended
    ? '取消挂起后，告警将重新统计在未处理严重告警播报语音中。'
    : '挂起后告警将不再统计在未处理严重告警播报语音中，直到您手动解除挂起！'

  try {
    // 等待用户确认
    await ElMessageBox.confirm(
      h('p', { style: 'text-indent: 2em; margin: 0;' }, messageText),
      isSuspended ? '提示' : '警告',
      {
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        type: isSuspended ? 'success' : 'warning',
        center: true,
      },
    )
    // 用户点击确认后执行
    const resultMessageText = isSuspended ? '告警已取消挂起！' : '告警已挂起！'

    // 调用挂起接口
    if (isSuspended) {
      await unSuspendAlarm(selectedEventIds.value)
    } else {
      await suspendAlarm(selectedEventIds.value)
    }
    // 等待接口完成后刷新数据
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 300))
    // 清空聚合模式选中集合，避免刷新后残留选中项
    clearAggregateSelection()
    clearVirtualSelection()
    // 刷新数据
    refresh()
    // 清空选中行数组
    selectedRows.value = []
    // 接口成功后显示成功提示
    if (messageInstance.value) {
      ElMessage.closeAll()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }

    messageInstance.value = ElMessage.success({
      message: resultMessageText,
      duration: 1500,
      offset: window.innerHeight / 2 - 20,
      onClose: () => {
        messageInstance.value = null
      },
    })

  } catch (error) {
    // 清空选中行数组
    clearAggregateSelection()
    clearVirtualSelection()
    selectedRows.value = []
    // 用户点击取消或接口失败
    if (error === 'cancel' || error === 'close') {
      // 用户取消操作
      ElMessage({
        type: 'info',
        message: '挂起操作已取消！',
      })
    } else {

      // 接口失败时显示错误提示
      if (messageInstance.value) {
        ElMessage.closeAll()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }

      messageInstance.value = ElMessage.error({
        message: error.message || '挂起操作失败',
        duration: 1500,
        offset: window.innerHeight / 2 - 20,
        onClose: () => {
          messageInstance.value = null
        },
      })
    }
  }
}
/**
 * 表格中《操作》中触发工单按钮回调函数
 * @param row
 */
const handleCreateTicket = (row) => {
  // row 为表格列传入的当前行变量
  // 将当前选中的行数据保存到响应式变量中
  // 这些数据将被用于查看对话框的内容展示
  currentRow.value = row
  // 获取告警事件ID
  orderModel.value.eventId = row.event_id
  orderModel.value.system_name = row.system_name
  orderModel.value.orderHandleOpinion = row.alarm_details
  // 打开触发工单对话框
  dialogVisibleOrder.value = true
}
// 触发工单模态框中提交工单按钮回调函数
const createTicket = async () => {
  try {
    // 当用户名和密码为空时
    if (orderModel.value.userGroup === '' || orderModel.value.username === '') {
      // 如果已有提示框在显示，先关闭它
      if (messageInstance.value) {
        // 关闭所有消息
        ElMessage.closeAll()
        // 等待消息关闭动画完成
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      messageInstance.value = ElMessage.warning({
        message: '用户组名或用户名不能为空',
        duration: 500, // 显示持续时间(毫秒)
        offset: window.innerHeight / 2 - 140, // 垂直偏移量，使消息垂直居中
        onClose: () => {
          // 消息关闭时的回调
          messageInstance.value = null // 清空消息实例引用
        },
      })
      return
    }
    await creatOrder(orderModel.value)
      .then(async () => {
        // 关闭工单模态框
        dialogVisibleOrder.value = false
        // 清空数据模型
        orderModel.value.system_name = ''
        orderModel.value.eventId = ''
        orderModel.value.userGroup = ''
        orderModel.value.username = ''
        orderModel.value.orderHandleOpinion = ''
        // 更新数据
        refresh()
        // 显示成功提示消息
        if (messageInstance.value) {
          // 先关闭所有可能存在的消息
          ElMessage.closeAll()
          // 等待消息关闭动画完成
          await new Promise((resolve) => setTimeout(resolve, 0))
        }

        // 显示成功提示
        messageInstance.value = ElMessage.success({
          message: '工单创建成功', // 成功提示内容
          duration: 1000, // 显示持续时间(毫秒)
          offset: window.innerHeight / 2 - 140, // 垂直偏移量，使消息垂直居中
          onClose: () => {
            // 消息关闭时的回调
            messageInstance.value = null // 清空消息实例引用
          },
        })
      })
      .catch(async () => {
        // 显示成功提示消息
        if (messageInstance.value) {
          // 先关闭所有可能存在的消息
          ElMessage.closeAll()
          // 等待消息关闭动画完成
          await new Promise((resolve) => setTimeout(resolve, 0))
        }

        // 显示成功提示
        messageInstance.value = ElMessage.error({
          message: '工单创建失败', // 成功提示内容
          duration: 1000, // 显示持续时间(毫秒)
          offset: window.innerHeight / 2 - 20, // 垂直偏移量，使消息垂直居中
          onClose: () => {
            // 消息关闭时的回调
            messageInstance.value = null // 清空消息实例引用
          },
        })
      })
  } catch (e) {
    console.log(e)
  }
}

/**
 * 《关闭》模态框中《确认》按钮回调函数
 *  关闭当前告警的异步函数
 *  处理告警关闭的完整流程：
 *  1. 准备关闭数据（当前行或选中行）
 *  2. 调用关闭接口
 *  3. 更新表格数据
 *  4. 显示操作结果
 * @returns {Promise<void>} - 返回一个Promise，表示异步操作的完成状态
 */
const closeCurrentAlert = async () => {
  try {
    // 立即显示表格加载状态
    loading.value = true
    console.log('start', new Date().getTime())
    // 单行关闭时将当前行加入到接口保存要关闭的event_id的selectedRows数组中
    // 多行关闭时直接通过表格的selected属性获取选中行。
    if (selectedRows.value.length === 0) {
      selectedRows.value.push(currentRow.value)
    }

    // 重要：在修改 tableData 之前先获取选中的 event IDs，使用闭包保存快照
    const eventIdsToClose = selectedRows.value.filter((row) => !(isAggregate.value && row.hasChildren)).map((row) => row.event_id)
    console.log('eventIdsToClose', eventIdsToClose)
    const handleUser = sessionStorage.getItem('user')
    // 重置模态框状态，关闭确认对话框
    DialogVisibleClose.value = false

    // 等待模态框关闭动画完成
    await nextTick()
    // 调用关闭告警接口
    // 参数：选中的告警ID列表和处理意见
    // await：阻塞代码执行，等待异步函数closeAlert执行完成
    await closeAlert(selectedEventIds.value, handleOpinion.value, handleUser)
    console.log('tableData1', tableData.value)
    // 根据是否为聚合模式采用不同的数据移除策略
    if (isAggregate.value) {
      // 聚合模式：从树形结构中移除节点
      removeNodesFromTree(tableData.value, selectedEventIds.value)
    } else {
      // 非聚合模式：从平面数组中移除
      // removeNodesFromArray(tableData.value, selectedEventIds.value)
      // 非聚合模式：使用批量过滤替代多次 splice
      tableData.value = tableData.value.filter((item) => !selectedEventIds.value.includes(item.event_id))
    }
    console.log('tableData2', tableData.value)
    // 清空选中行数组
    clearAggregateSelection()
    clearVirtualSelection()
    selectedRows.value = []
    // 清除表格的选中状态，这样即使旧数据重新被加载进来，也不会保持选择状态
    tableRef.value?.clearSelection()
    // 重置处理意见
    handleOpinion.value = ''
    // 关闭加载状态
    loading.value = false
    // 显示成功提示消息
    await nextTick()
    if (messageInstance.value) {
      // 先关闭所有可能存在的消息
      ElMessage.closeAll()
      // 等待消息关闭动画完成
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 显示成功提示
    messageInstance.value = ElMessage.success({
      message: '告警关闭成功', // 成功提示内容
      duration: 1500, // 显示持续时间(毫秒)
      offset: window.innerHeight / 2 - 20, // 垂直偏移量，使消息垂直居中
      onClose: () => {
        // 消息关闭时的回调
        messageInstance.value = null // 清空消息实例引用
      },
    })
    console.log('endtiime', new Date().getTime())
    // 错误处理部分
  } catch (error) {
    // 关闭加载状态
    loading.value = false
    if (messageInstance.value) {
      // 如果已有提示框在显示，先关闭它
      ElMessage.closeAll()
      // 等待消息关闭动画完成
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    // 显示错误提示消息
    messageInstance.value = ElMessage.error({
      message: error.message, // 错误信息内容
      duration: 1000, // 显示持续时间(毫秒)
      offset: window.innerHeight / 2 - 20, // 垂直偏移量，使消息垂直居中
      onClose: () => {
        // 消息关闭时的回调
        messageInstance.value = null // 清空消息实例引用
      },
    })
  }
}

// 从树形结构中移除已关闭的子项
const removeNodesFromTree = (treeData, eventIdsToRemove) => {
  const removeSet = new Set(eventIdsToRemove)
  const expandedNext = new Set(expandedRootIds.value)
  const countsNext = { ...loadedChildCounts.value }

  for (let i = treeData.length - 1; i >= 0; i--) {
    const node = treeData[i]
    if (node.isHostNode) {
      // 根节点本身被关闭：移除整个根节点
      if (removeSet.has(node.event_id)) {
        treeData.splice(i, 1)
        expandedNext.delete(node.event_id)
        delete countsNext[node.event_id]
        continue
      }
      const children = node._cachedChildren
      if (Array.isArray(children) && children.length > 0) {
        const remaining = children.filter((child) => !removeSet.has(child.event_id))
        if (remaining.length !== children.length) {
          if (remaining.length === 0) {
            // 所有子项都已关闭，移除根节点
            treeData.splice(i, 1)
            expandedNext.delete(node.event_id)
            delete countsNext[node.event_id]
            continue
          }
          node._cachedChildren = remaining
          updateRootNodeStatistics(node)
          if (expandedNext.has(node.event_id)) {
            countsNext[node.event_id] = Math.min(countsNext[node.event_id] ?? CHILD_PAGE_SIZE, remaining.length)
          }
        }
      } else {
        treeData.splice(i, 1)
        expandedNext.delete(node.event_id)
        delete countsNext[node.event_id]
      }
    } else if (removeSet.has(node.event_id)) {
      treeData.splice(i, 1)
    }
  }

  expandedRootIds.value = expandedNext
  loadedChildCounts.value = countsNext
  // 触发依赖 tableData 的响应式更新
  if (tableData.value === treeData) {
    tableData.value = [...treeData]
  }
}

// 从平面数组中移除节点的辅助函数
const removeNodesFromArray = (arrayData, eventIdsToRemove) => {
  // for (let i = arrayData.length - 1; i >= 0; i--) {
  //   if (eventIdsToRemove.includes(arrayData[i].event_id)) {
  //     arrayData.splice(i, 1)
  //   }
  // }
  const idsToRemoveSet = new Set(eventIdsToRemove)
  for (let i = arrayData.length - 1; i >= 0; i--) {
    if (idsToRemoveSet.has(arrayData[i].event_id)) {
      arrayData.splice(i, 1)
    }
  }
}

// 更新根节点统计信息
const updateRootNodeStatistics = (rootNode) => {
  if ((rootNode.children && rootNode.children.length > 0) || (rootNode._cachedChildren && rootNode._cachedChildren.length > 0)) {
    const stats = {
      total: rootNode._cachedChildren ? rootNode._cachedChildren.length : 0,
      critical: rootNode._cachedChildren ? rootNode._cachedChildren.filter((child) => child.severity === '严重').length : 0,
      important: rootNode._cachedChildren ? rootNode._cachedChildren.filter((child) => child.severity === '重要').length : 0,
      normal: rootNode._cachedChildren ? rootNode._cachedChildren.filter((child) => child.severity === '一般').length : 0,
      ordinary: rootNode._cachedChildren ? rootNode._cachedChildren.filter((child) => child.severity === '普通').length : 0,
      processed: rootNode._cachedChildren
        ? rootNode._cachedChildren.filter((child) => child.state === '已分派' || child.state === '已关闭').length
        : 0,
      unprocessed: rootNode._cachedChildren ? rootNode._cachedChildren.filter((child) => child.state === '未处理').length : 0,
    }

    rootNode.statistics = stats
    rootNode.alarm_details = `(总计：${stats.total}, 严重：${stats.critical},重要：${stats.important},一般：${stats.normal},普通：${stats.ordinary})`

    // 更新根节点的最高级别和最新时间
    rootNode.severity = getHighestSeverity(rootNode._cachedChildren)
    rootNode.occurrenceTime = getLatestTime(rootNode._cachedChildren)
  }
}

// 获取最高级别（从 treeData.js 中提取的逻辑）
const getHighestSeverity = (children) => {
  // 定义严重程度顺序映射，数值越大表示级别越高
  const severityOrder = { 严重: 4, 重要: 3, 一般: 2, 普通: 1 }

  // 如果没有子节点，返回默认级别
  if (!children || children.length === 0) {
    return '普通'
  }

  // 使用 reduce 方法遍历数组，找出最高严重级别
  return children.reduce((highest, alarm) => {
    const currentLevel = severityOrder[alarm.severity] || 0
    const highestLevel = severityOrder[highest] || 0

    // 如果当前报警级别高于已知最高级别，更新最高级别
    return currentLevel > highestLevel ? alarm.severity : highest
  }, '普通') // 初始最高级别设为"普通"
}

// 获取最新时间（从 treeData.js 中提取的逻辑）
const getLatestTime = (children) => {
  return children.reduce((latest, alarm) => {
    const currentTime = new Date(alarm.occurrenceTime)
    const latestTime = new Date(latest)
    return currentTime > latestTime ? alarm.occurrenceTime : latest
  }, '1970-01-01 00:00:00')
}
// 添加防循环标志（非聚合模式使用）
let isSyncingSelection = false

// 切换根节点展开/折叠：首次展开直接加载默认 20 条子项（数据已在内存，无需人为延迟）
const toggleRowExpansion = (row) => {
  if (!isAggregate.value) return
  const rootId = row.event_id
  const originalRoot = findRootById(rootId) || row
  const children = getCachedChildren(originalRoot)

  if (expandedRootIds.value.has(rootId)) {
    const next = new Set(expandedRootIds.value)
    next.delete(rootId)
    expandedRootIds.value = next
    tableRef.value?.toggleRowExpansion(originalRoot, false)
    return
  }
  if (children.length === 0 || loadingRootIds.value.has(rootId)) return

  const nextExpanded = new Set(expandedRootIds.value)
  nextExpanded.add(rootId)
  expandedRootIds.value = nextExpanded
  if (!loadedChildCounts.value[rootId]) {
    loadedChildCounts.value = {
      ...loadedChildCounts.value,
      [rootId]: Math.min(CHILD_PAGE_SIZE, children.length),
    }
  }
  // 立即展开，子项面板同帧渲染
  tableRef.value?.toggleRowExpansion(originalRoot, true)
}

// 检查根节点是否展开
const isRowExpanded = (row) => {
  return expandedRootIds.value.has(row.event_id)
}

// 处理父子节点联动选择的函数
// 完全重写的父子节点联动处理函数
const syncParentChildSelection = () => {
  // 防止无限循环
  if (isSyncingSelection) {
    console.log('跳过同步，已在同步中...')
    return
  }
  if (!isAggregate.value || !tableRef.value) return
  try {
    isSyncingSelection = true
    console.log('开始同步选择状态...')
    // 获取当前表格中所有选中的行
    const currentSelection = tableRef.value.getSelectionRows()
    console.log(
      '当前选中行:',
      currentSelection.map((row) => ({
        id: row.event_id,
        type: row.hasChildren ? 'parent' : 'child',
        root: row.hasChildren ? row : '',
      })),
    )

    // 找出所有根节点（无论是否选中）
    const allParents = currentPageData.value.filter((row) => row.hasChildren)

    allParents.forEach((parent) => {
      const isParentSelected = currentSelection.some((row) => row.event_id === parent.event_id)
      console.log(`isParentSelected: ${isParentSelected}`)
      // 获取子节点
      let childNodes = []
      if (parent.children && parent.children.length > 0) {
        childNodes = parent.children
      } else if (parent._cachedChildren) {
        childNodes = parent._cachedChildren
      }
      console.log('childNodes', childNodes)
      const selectedChildren = childNodes.filter((child) => currentSelection.some((selected) => selected.event_id === child.event_id))
      console.log('selectedChildren', selectedChildren)
      console.log(`父节点 ${parent.event_id}: 选中=${isParentSelected}, 子节点总数=${childNodes.length}, 已选中子节点=${selectedChildren.length}`)

      if (isParentSelected) {
        // 父节点被选中 -> 确保所有子节点都被选中
        childNodes.forEach((child) => {
          if (!currentSelection.some((selected) => selected.event_id === child.event_id)) {
            console.log('补选子节点:', child.event_id)
            tableRef.value.toggleRowSelection(child, true)
          }
        })
      } else if (selectedChildren.length > 0 && selectedChildren.length < childNodes.length) {
        // 部分子节点被选中 -> 设置父节点为半选状态
        console.log('设置父节点半选状态:', parent.event_id)
        // Element Plus 会自动处理半选状态的显示
      }
      console.log('已选中子节点:', selectedEventIds.value)
    })
  } finally {
    // 确保标志位被重置
    setTimeout(() => {
      isSyncingSelection = false
      console.log('同步完成')
    }, 0)
  }
}
// 新增：处理子节点选择变化影响父节点状态的函数
const updateParentNodeState = (childNode) => {
  // 防止在同步过程中执行
  if (isSyncingSelection) return
  const parentNode = findParentNode(childNode.event_id)
  if (!parentNode) return

  let childNodes = []
  if (parentNode.children && parentNode.children.length > 0) {
    childNodes = parentNode.children
  } else if (parentNode._cachedChildren) {
    childNodes = parentNode._cachedChildren
  }

  const selectedChildren = childNodes.filter((child) => selectedRows.value.some((selected) => selected.event_id === child.event_id))

  console.log(`父节点 ${parentNode.event_id} 的子节点选择情况: ${selectedChildren.length}/${childNodes.length}`)

  // 根据子节点选择情况更新父节点状态
  if (selectedChildren.length === childNodes.length && childNodes.length > 0) {
    // 所有子节点都被选中 -> 选中父节点
    if (!selectedRows.value.some((row) => row.event_id === parentNode.event_id)) {
      console.log('所有子节点选中，选中父节点:', parentNode.event_id)
      tableRef.value?.toggleRowSelection(parentNode, true)
    }
  } else if (selectedChildren.length === 0) {
    // 没有子节点被选中 -> 取消父节点选择
    if (selectedRows.value.some((row) => row.event_id === parentNode.event_id)) {
      console.log('无子节点选中，取消父节点:', parentNode.event_id)
      tableRef.value?.toggleRowSelection(parentNode, false)
    }
  }
  // 部分子节点被选中时，Element Plus 会自动显示半选状态
}
// 优化后的 batchUpdateSelection（恢复防循环机制）
let isBatchProcessing = false

// 批量更新函数 - 一次性处理多个选择操作
const batchUpdateSelection = (operations) => {
  // if (isSyncingSelection || !tableRef.value) return
  //
  // isSyncingSelection = true
  // 简单有效的并发控制
  if (isBatchProcessing) {
    console.log('批量操作正在进行中，排队等待...')
    setTimeout(() => batchUpdateSelection(operations), 50)
    return
  }
  if (!tableRef.value) return
  isBatchProcessing = true
  try {
    console.log(`批量处理 ${operations.length} 个选择操作`)

    // 收集所有需要操作的节点
    const nodesToSelect = []
    const nodesToDeselect = []

    operations.forEach((op) => {
      if (op.action === 'select') {
        nodesToSelect.push(op.node)
      } else {
        nodesToDeselect.push(op.node)
      }
    })

    // 批量执行选择操作
    if (nodesToSelect.length > 0) {
      console.log(`批量选中 ${nodesToSelect.length} 个节点`)
      nodesToSelect.forEach((node) => {
        tableRef.value.toggleRowSelection(node, true)
      })
    }

    if (nodesToDeselect.length > 0) {
      console.log(`批量取消 ${nodesToDeselect.length} 个节点`)
      nodesToDeselect.forEach((node) => {
        tableRef.value.toggleRowSelection(node, false)
      })
    }
  } finally {
    setTimeout(() => {
      isBatchProcessing = false
      // isSyncingSelection = false
    }, 0)
  }
}
// 查看告警详情中标签页默认值
const activeName = ref('基本信息')

// 标签页点击事件
const handleClick = (tab, event) => {
  console.log(tab, event)
}
onUnmounted(() => {
  stopBlinkTimer()
  clearExpandStates()
  clearAggregateSelection()
  clearVirtualSelection()
  if (tableResizeObserver) {
    tableResizeObserver.disconnect()
    tableResizeObserver = null
  }
  // 清空当前选择行
  selectedRows.value = []
  tableRef.value?.clearSelection()
  // 重置到第一页
  currentPage.value = 1
  // 页面刷新时清空根节点缓存
  // recordNodes.clear()
})
</script>

<template>
  <div class="item-page-container" ref="itemPageRef">
    <!-- 工具栏 -->
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px">
      <!-- 左侧：全选/反选按钮 -->
      <div style="display: flex; align-items: center; gap: 10px; position: relative">
        <span style="font-size: 14px; font-weight: 600; color: #303133; user-select: none">告警列表</span>
        <span style="width: 1px; height: 24px; background: #e2e8f0; margin: 0 12px"></span>
        <el-button type="info" plain @click="handleSelectAll">全选</el-button>
        <el-button type="info" plain @click="handleReverseSelection">反选</el-button>
        <span v-if="selectedRows.length > 0" class="selected-count-tip">已选 {{ selectedRows.length }} 条</span>
      </div>

      <!-- 中间：搜索框 + 聚合开关 -->
      <div style="display: flex; align-items: center; gap: 12px">
        <el-input
          v-model="localSearchText"
          placeholder="搜索告警内容、系统、主机、IP..."
          clearable
          :prefix-icon="Search"
          style="width: 280px"
          @clear="clearLocalSearch"
        />
        <el-switch
          v-model="isAggregate"
          v-if="permissionStore.hasPermission('alarm:aggregation')"
          class="aggregate-switch"
          size="small"
          inline-prompt
          width="52"
          active-text="聚合"
          inactive-text="不聚合"
        />
      </div>

      <!-- 右侧：操作按钮 -->
      <div style="display: flex; align-items: center; gap: 10px">
        <el-button v-if="permissionStore.hasPermission('alarm:refresh')" type="info" plain @click="refresh" class="refresh-btn">
          <svg class="icon-svg" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></svg>
        </el-button>
        <el-button v-if="permissionStore.hasPermission('alarm:export')" type="info" plain @click="exportAlarmData" class="export-btn">
          <svg class="icon-svg sm" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          &nbsp;导出
        </el-button>
        <el-button v-if="permissionStore.hasPermission('alarm:batchClose')" type="danger" @click="batchClose" class="batch-close-btn">
          <svg class="icon-svg sm" viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>
          &nbsp;批量关闭
        </el-button>
      </div>
    </div>
    <!-- 表格 -->
    <div class="table-container" ref="tableContainerRef">
      <!-- 全局加载遮罩 -->
      <transition name="mode-fade">
        <div v-if="globalLoading" class="global-loading-overlay">
          <div class="loading-content">
            <span class="loading-spinner"></span>
            <div class="loading-texts">
              <div class="loading-title">{{ isAggregate ? '正在切换到聚合视图' : '正在切换到列表视图' }}</div>
              <div class="loading-subtitle">正在整理告警数据，请稍候…</div>
            </div>
          </div>
        </div>
      </transition>

      <!-- 统一的表格（支持虚拟滚动） -->
      <el-table
        ref="tableRef"
        :data="displayTableData"
        :height="tableViewportHeight > 0 ? tableViewportHeight : '100%'"
        :size="'small'"
        :row-style="getTableRowStyle"
        :row-class-name="getTableRowClassName"
        style="width: 100%; font-size: 13px; color: #303133"
        :cell-style="({ column, row }) => {
          if (row.__spacer__) return { padding: 0, border: 'none' }
          if (column.prop === 'alarm_details') return { textAlign: 'left', padding: '6px 14px' }
          return { textAlign: 'center', padding: '6px 0' }
        }"
        :header-cell-style="{ textAlign: 'center', background: '#f1f5f9', color: '#64748b', fontWeight: '600', fontSize: '12px', padding: '10px 0' }"
        row-key="event_id"
        @selection-change="handleSelectionChange"
        @sort-change="handleSortChange"
        v-loading="loading"
        @select="handleRowSelect"
        :select-on-indeterminate="false"
        @select-all="handleSelectAllHeader"
        @scroll="handleTableScroll"
      >
        <!-- 统一自定义多选列：所有模式/分页大小列结构一致，避免切换每页条数时列重算导致行高跳动 -->
        <el-table-column label="" width="46" align="center" :resizable="false" class-name="agg-select-column">
          <template #header>
            <el-checkbox
              v-if="isAggregate"
              :model-value="isPageAllSelected"
              :indeterminate="isPageIndeterminate"
              :disabled="currentPageData.length === 0"
              @change="toggleSelectAllAggregate"
            />
            <el-checkbox
              v-else
              :model-value="isVirtualPageAllSelected"
              :indeterminate="isVirtualPageIndeterminate"
              :disabled="currentPageData.length === 0"
              @change="toggleSelectAllVirtual"
            />
          </template>
          <template #default="{ row }">
            <span v-if="row.__spacer__"></span>
            <!-- 聚合模式：根节点全选/半选其下所有子项 -->
            <el-checkbox
              v-else-if="isAggregate"
              :model-value="isRootChecked(row.event_id)"
              :indeterminate="isRootIndeterminate(row.event_id)"
              :disabled="getTotalChildCount(row) === 0"
              @click.stop
              @change="(val) => toggleRootSelection(row, val)"
            />
            <!-- 非聚合虚拟滚动模式：行多选框 -->
            <el-checkbox
              v-else
              :model-value="isVirtualRowSelected(row.event_id)"
              @click.stop
              @change="(val) => toggleVirtualRowSelection(row, val)"
            />
          </template>
        </el-table-column>
        <!-- 自定义展开列 -->
        <el-table-column v-if="isAggregate" label="聚合" width="60" align="center" :resizable="false">
          <template #default="{ row }">
            <div class="expand-column" @click.stop="toggleRowExpansion(row)">
              <el-button
                v-if="row.hasChildren"
                :icon="isRootLoading(row.event_id) ? Loading : isRowExpanded(row) ? Minus : Plus"
                circle
                size="small"
                class="expand-btn"
                :class="{ expanded: isRowExpanded(row), 'is-loading-icon': isRootLoading(row.event_id) }"
                :disabled="isRootLoading(row.event_id)"
              />
              <div v-else class="empty-expand"></div>
            </div>
          </template>
        </el-table-column>
        <!--        <el-table-column label="序号" type="index" :index="(index) => (currentPage - 1) * pageSize + index + 1" min-width="4%" :resizable="false" />-->
        <el-table-column label="序号" min-width="5%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示序号 -->
            <span v-if="row.__spacer__"></span>
            <span v-else-if="isAggregate" class="root-count-badge" :title="`共 ${getTotalChildCount(row)} 条告警`">
              {{ getTotalChildCount(row) }}
            </span>
            <span v-else>
              <!-- 非聚合模式：正常序号 -->
              {{ getRealRowIndex(row) }}
            </span>
          </template>
        </el-table-column>

        <el-table-column prop="event_id" label="事件ID" v-if="false" />
        <el-table-column prop="alarm_details" label="告警内容" :min-width="isAggregate ? '28%' : '24%'" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <div v-if="row.__spacer__"></div>
            <div
              v-else-if="isAggregate"
              class="alarm-content-cell root-alarm-content"
              :title="row.alarm_details"
              v-html="highlightText(row.alarm_details)"
            ></div>
            <div
              v-else
              class="alarm-content-cell"
              :title="row.alarm_details"
              :style="{
                color: row.severity === '严重' ? '#dc2626' : 'inherit',
                fontWeight: row.severity === '严重' ? '600' : '400'
              }"
              v-html="highlightText(row.alarm_details)"
            ></div>
          </template>
        </el-table-column>
        <el-table-column prop="severity" label="级别" :sortable="false" min-width="8%" :resizable="false">
          <template #default="scope">
            <!-- 空白行不显示内容 -->
            <div v-if="scope.row.__spacer__"></div>
            <el-tag
              v-else
              size="small"
              effect="light"
              round
              class="severity-tag"
              :style="{
                backgroundColor: getSeverityBgColor(scope.row.severity),
                borderColor: getSeverityBorderColor(scope.row.severity),
                color: getSeverityTextColor(scope.row.severity)
              }"
            >
              <span
                class="severity-indicator-small"
                :class="{ 'severity-blink': blinkTrigger && scope.row.severity === '严重' && scope.row.state !== '已关闭' }"
                :style="{ backgroundColor: getSeverityColor(scope.row.severity) }"
              ></span>
              {{ scope.row.severity }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="state" label="状态" min-width="5%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <div v-if="row.__spacer__"></div>
            <span v-else-if="isAggregate" class="root-placeholder">—</span>
            <el-tag
              v-else
              :type="getStateType(row.state)"
              size="small"
              effect="light"
              round
            >
              {{ row.state }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="system_name" label="业务系统" show-overflow-tooltip min-width="10%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <span v-if="row.__spacer__"></span>
            <span v-else v-html="highlightText(row.system_name)"></span>
          </template>
        </el-table-column>
        <el-table-column prop="category" label="分类" show-overflow-tooltip min-width="5%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <span v-if="row.__spacer__"></span>
            <span v-else v-html="highlightText(row.category)"></span>
          </template>
        </el-table-column>
        <el-table-column prop="object" label="主机名" min-width="8%" show-overflow-tooltip :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <div v-if="row.__spacer__"></div>
            <span v-else-if="isAggregate" class="root-placeholder">—</span>
            <el-button v-else type="primary" class="truncate-button" plain @click="handleView(row)" style="max-width: 100%; overflow: hidden; padding: 4px 8px; font-size: 12px; min-height: 28px; height: 28px">
              <span v-html="highlightText(row.object)"></span>
            </el-button>
          </template>
        </el-table-column>
        <el-table-column prop="ip" label="IP地址" show-overflow-tooltip min-width="8%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <span v-if="row.__spacer__"></span>
            <span v-else v-html="highlightText(row.ip)"></span>
          </template>
        </el-table-column>
        <el-table-column prop="occurrenceTime" label="发生时间" min-width="10%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <span v-if="row.__spacer__"></span>
            <span v-else v-html="highlightText(row.occurrenceTime)"></span>
          </template>
        </el-table-column>
        <el-table-column prop="processingTime" label="处理时间" min-width="10%" :resizable="false">
          <template #default="{ row }">
            <!-- 空白行不显示内容 -->
            <span v-if="row.__spacer__"></span>
            <span v-else v-html="highlightText(row.processingTime)"></span>
          </template>
        </el-table-column>
        <el-table-column prop="operation" label="操作" min-width="5%" :resizable="false">
          <template #default="scope">
            <!-- 空白行不显示操作按钮 -->
            <div v-if="scope.row.__spacer__"></div>
            <div v-else class="operation-buttons" style="display: flex; justify-content: space-around; align-items: center; user-select: none">
              <el-dropdown trigger="click">
                <el-button type="primary" :icon="Edit" :disabled="isAggregate && scope.row.hasChildren"> </el-button>
                <template #dropdown>
                  <el-dropdown-menu style="user-select: none">
                    <el-dropdown-item @click="handleView(scope.row)" style="color: #409eff; font-weight: bold"> 查看 </el-dropdown-item>
                    <el-dropdown-item
                      :disabled="scope.row.state === '已关闭'"
                      @click="handleClose(scope.row)"
                      :class="{ isActive: !(scope.row.state === '已关闭') }"
                    >
                      关闭
                    </el-dropdown-item>
                    <el-dropdown-item
                      :disabled="scope.row.state === '已关闭' || scope.row.state === '已分派'"
                      @click="handleCreateTicket(scope.row)"
                      :class="{ isActive: !(scope.row.state === '已关闭' || scope.row.state === '已分派') }"
                    >
                      触发工单
                    </el-dropdown-item>
                    <el-dropdown-item
                      :disabled="scope.row.state === '已关闭'"
                      @click="suspend(scope.row)"
                      :class="{ isActive: !(scope.row.state === '已关闭') }"
                    >
                      {{ scope.row.state === '已挂起' ? '取消挂起' : '挂起' }}
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
          </template>
        </el-table-column>
        <!-- 聚合模式：展开行内部渲染子项面板，独立滚动（滚动只作用于当前展开的子项） -->
        <el-table-column v-if="isAggregate" type="expand" width="1" class-name="aggregate-expand-column">
          <template #default="{ row }">
            <div class="aggregate-children-panel">
              <div class="children-panel-head">
                <span class="children-panel-title">
                  <span class="children-panel-dot" :style="{ backgroundColor: getSeverityColor(row.severity) }"></span>
                  告警明细
                </span>
                <span class="children-panel-count">
                  已显示 {{ getLoadedChildren(row).length }} / {{ getTotalChildCount(row) }} 条
                </span>
              </div>
              <el-scrollbar
                class="children-scroll"
                max-height="360px"
                @scroll="(e) => handleChildrenScroll(e, row.event_id)"
                @wheel.stop
                :ref="(el) => registerChildrenScrollbar(row.event_id, el)"
              >
                <table class="children-table">
                  <thead>
                    <tr>
                      <th style="width: 44px"></th>
                      <th style="width: 52px">序号</th>
                      <th class="col-alarm">告警内容</th>
                      <th style="width: 86px">级别</th>
                      <th style="width: 82px">状态</th>
                      <th style="width: 120px">业务系统</th>
                      <th style="width: 80px">分类</th>
                      <th style="width: 130px">主机名</th>
                      <th style="width: 120px">IP地址</th>
                      <th style="width: 158px">发生时间</th>
                      <th style="width: 158px">处理时间</th>
                      <th style="width: 62px">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(child, idx) in getLoadedChildren(row)" :key="child.event_id" class="children-data-row" :class="getRowClassName({ row: child })">
                      <td class="col-check">
                        <el-checkbox
                          :model-value="isChildSelected(child.event_id)"
                          @click.stop
                          @change="(val) => toggleChildSelection(child, val)"
                        />
                      </td>
                      <td class="col-index">{{ idx + 1 }}</td>
                      <td class="col-alarm">
                        <div
                          class="alarm-content-cell"
                          :title="child.alarm_details"
                          :style="{
                            color: child.severity === '严重' ? '#dc2626' : 'inherit',
                            fontWeight: child.severity === '严重' ? '600' : '400'
                          }"
                          v-html="highlightText(child.alarm_details)"
                        ></div>
                      </td>
                      <td>
                        <el-tag
                          size="small"
                          effect="light"
                          round
                          class="severity-tag"
                          :style="{
                            backgroundColor: getSeverityBgColor(child.severity),
                            borderColor: getSeverityBorderColor(child.severity),
                            color: getSeverityTextColor(child.severity)
                          }"
                        >
                          <span
                            class="severity-indicator-small"
                            :class="{ 'severity-blink': blinkTrigger && child.severity === '严重' && child.state !== '已关闭' }"
                            :style="{ backgroundColor: getSeverityColor(child.severity) }"
                          ></span>
                          {{ child.severity }}
                        </el-tag>
                      </td>
                      <td>
                        <el-tag :type="getStateType(child.state)" size="small" effect="light" round>
                          {{ child.state }}
                        </el-tag>
                      </td>
                      <td class="text-ellipsis" :title="child.system_name">{{ child.system_name || '-' }}</td>
                      <td class="text-ellipsis" :title="child.category">{{ child.category || '-' }}</td>
                      <td class="col-object">
                        <el-button
                          type="primary"
                          class="truncate-button"
                          plain
                          size="small"
                          @click="handleView(child)"
                          style="max-width: 100%; overflow: hidden; padding: 2px 6px; font-size: 12px; min-height: 24px; height: 24px"
                        >
                          <span v-html="highlightText(child.object)"></span>
                        </el-button>
                      </td>
                      <td class="text-ellipsis" :title="child.ip">{{ child.ip || '-' }}</td>
                      <td class="text-ellipsis" :title="child.occurrenceTime">{{ child.occurrenceTime || '-' }}</td>
                      <td class="text-ellipsis" :title="child.processingTime">{{ child.processingTime || '-' }}</td>
                      <td class="col-op">
                        <el-dropdown trigger="click">
                          <el-button type="primary" :icon="Edit" size="small"></el-button>
                          <template #dropdown>
                            <el-dropdown-menu style="user-select: none">
                              <el-dropdown-item @click="handleView(child)" style="color: #409eff; font-weight: bold"> 查看 </el-dropdown-item>
                              <el-dropdown-item
                                :disabled="child.state === '已关闭'"
                                @click="handleClose(child)"
                                :class="{ isActive: !(child.state === '已关闭') }"
                              >
                                关闭
                              </el-dropdown-item>
                              <el-dropdown-item
                                :disabled="child.state === '已关闭' || child.state === '已分派'"
                                @click="handleCreateTicket(child)"
                                :class="{ isActive: !(child.state === '已关闭' || child.state === '已分派') }"
                              >
                                触发工单
                              </el-dropdown-item>
                              <el-dropdown-item
                                :disabled="child.state === '已关闭'"
                                @click="suspend(child)"
                                :class="{ isActive: !(child.state === '已关闭') }"
                              >
                                {{ child.state === '已挂起' ? '取消挂起' : '挂起' }}
                              </el-dropdown-item>
                            </el-dropdown-menu>
                          </template>
                        </el-dropdown>
                      </td>
                    </tr>
                    <tr v-if="getLoadedChildren(row).length < getTotalChildCount(row)" class="children-load-more-row">
                      <td colspan="12">
                        <div class="load-more-row-inner">
                          <span class="load-more-trigger">
                            <span class="load-more-text">
                              已显示 {{ getLoadedChildren(row).length }} / {{ getTotalChildCount(row) }} 条，继续向下滚动加载更多
                            </span>
                          </span>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </el-scrollbar>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <!-- 下方分页：显示总数、每页条数、页码导航 -->
    <div style="display: flex; justify-content: space-between; align-items: center; user-select: none">
      <!--  显示总数  -->
      <div style="display: flex; align-items: center">
        <span style="line-height: 20px">共 {{ displayData.length }} 条</span>
      </div>
      <div style="display: flex; align-items: center">
        <!--  每页条数  -->
        <div style="display: flex; align-items: flex-start; margin-right: 10px; user-select: none">
          <el-select v-model="pageSize" style="width: 70px; margin: 0" @change="handleSizeChange">
            <el-option v-for="item in pageSizeOptions" :key="item" :label="item" :value="item" />
          </el-select>
          <span style="line-height: 32px; margin-left: 10px">条/页</span>
        </div>
        <!--  页码导航  -->
        <div style="display: flex; align-items: center">
          <el-pagination
            background
            v-model:current-page="currentPage"
            :page-size="pageSize"
            :total="displayData.length"
            layout="prev, pager, next"
            @current-change="handleCurrentChange"
          />
        </div>
      </div>
    </div>
    <!--    查看按钮模态框  -->
    <el-dialog
      v-model="dialogVisibleView"
      top="15%"
      title="告警详情"
      width="80%"
      center
      style="user-select: text; min-height: 300px"
      destroy-on-close
      @close="
        () => {
          dialogVisibleView = false
        }
      "
    >
      <el-tabs v-model="activeName" type="card" class="demo-tabs" @tab-click="handleClick" style="user-select: none">
        <el-tab-pane label="基本信息" name="基本信息" style="user-select: text">
          <el-table
            :data="[currentRow]"
            border
            style="width: 100%; font-size: 13px; color: #303133"
            :cell-style="{ textAlign: 'center', verticalAlign: 'middle', padding: '8px 0' }"
            :header-cell-style="{
              textAlign: 'center',
              background: '#f5f7fa',
              color: '#303133',
              fontWeight: '600',
              fontSize: '14px',
              padding: '12px 0',
            }"
            :row-style="{ height: '60px' }"
          >
            <el-table-column prop="event_id" label="事件ID" min-width="10%" />
            <el-table-column prop="alarm_details" label="告警内容" min-width="20%" :resizable="false">
              <template #default="{ row }">
                {{ row.alarm_details || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="severity" label="级别" min-width="8%" :resizable="false">
              <template #default="scope">
                <el-tag
                  size="small"
                  effect="light"
                  round
                  class="severity-tag"
                  :style="{
                    backgroundColor: getSeverityBgColor(scope.row.severity),
                    borderColor: getSeverityBorderColor(scope.row.severity),
                    color: getSeverityTextColor(scope.row.severity)
                  }"
                >
                  <span
                    class="severity-indicator-small"
                    :style="{
                      backgroundColor: getSeverityColor(scope.row.severity),
                      opacity: (scope.row.severity === '严重' && scope.row.state !== '已关闭') ? blinkOpacity : 1
                    }"
                  ></span>
                  {{ scope.row.severity }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="state" label="状态" min-width="8%" :resizable="false">
              <template #default="{ row }">
                <el-tag
                  :type="getStateType(row.state)"
                  size="small"
                  effect="light"
                  round
                >
                  {{ row.state }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="system_name" label="业务系统" min-width="10%" :resizable="false">
              <template #default="{ row }">
                {{ row.system_name || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="category" label="分类" min-width="5%" :resizable="false">
              <template #default="{ row }">
                {{ row.category || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="object" label="主机名" min-width="10%" :resizable="false">
              <template #default="{ row }">
                {{ row.object || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="ip" label="IP地址" min-width="10%" :resizable="false">
              <template #default="{ row }">
                {{ row.ip || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="occurrenceTime" label="发生时间" min-width="10%" :resizable="false">
              <template #default="{ row }">
                {{ row.occurrenceTime || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="processingTime" label="处理时间" min-width="10%" :resizable="false">
              <template #default="{ row }">
                {{ row.processingTime || '-' }}
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
        <el-tab-pane v-if="currentRow.state === '已关闭'" label="处理过程" name="处理过程" style="user-select: text">
          <el-table
            :data="[currentRow]"
            border
            :cell-style="{ textAlign: 'center', verticalAlign: 'middle', padding: '8px 0' }"
            style="width: 100%; font-size: 13px; color: #303133"
            :header-cell-style="{
              textAlign: 'center',
              background: '#f5f7fa',
              color: '#303133',
              fontWeight: '600',
              fontSize: '14px',
              padding: '12px 0',
            }"
            :row-style="{ height: '60px' }"
          >
            <el-table-column prop="event_id" label="事件ID" min-width="10%" />
            <el-table-column prop="Alarm_Handler" label="处理人" min-width="15%" :resizable="false">
              <template #default="{ row }">
                {{ row.Alarm_Handler || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="processingTime" label="处理时间" min-width="25%" :resizable="false">
              <template #default="{ row }">
                {{ row.processingTime || '-' }}
              </template>
            </el-table-column>
            <el-table-column prop="alert_remarks" label="处理意见" min-width="50%" :resizable="false">
              <template #default="{ row }">
                {{ row.alert_remarks || '-' }}
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
      </el-tabs>
    </el-dialog>
    <!-- 关闭按钮模态框 -->
    <el-dialog
      v-model="DialogVisibleClose"
      top="10%"
      title="关闭告警"
      width="30%"
      center
      :show-close="false"
      @close="
        () => {
          handleOpinion = ''
          DialogVisibleClose = false
        }
      "
    >
      <div style="font-size: 20px; color: #606266; user-select: none">处理意见：</div>
      <div style="display: flex; align-items: center; justify-content: center; margin-bottom: 15px; margin-top: 5px">
        <el-input
          v-model="handleOpinion"
          style="width: 100%; font-size: 16px"
          type="textarea"
          :autosize="{ maxRows: 10, minRows: 5 }"
          resize="none"
          placeholder="请输入……"
          maxlength="100"
          show-word-limit
        />
      </div>
      <div style="display: flex; align-items: center; justify-content: flex-end; margin-top: 10px">
        <el-button type="primary" @click="handleOpinion = ''">清空</el-button>
        <el-button type="primary" @click="closeCurrentAlert">确认</el-button>
        <el-button
          type="primary"
          @click="
            async () => {
              DialogVisibleClose = false
              // 等待模态框关闭动画完成
              await nextTick()
              handleOpinion = ''
            }
          "
          >取消</el-button
        >
      </div>
    </el-dialog>
    <!-- 触发工单按钮模态框 -->
    <el-dialog
      v-model="dialogVisibleOrder"
      top="10%"
      title="触发工单"
      width="30%"
      center
      :show-close="false"
      @close="
        () => {
          orderModel.system_name = ''
          orderModel.eventId = ''
          orderModel.userGroup = ''
          orderModel.username = ''
          orderModel.orderHandleOpinion = ''
          dialogVisibleOrder = false
        }
      "
    >
      <el-form :inline="true" :model="orderModel" style="display: flex; align-items: center; flex-wrap: wrap; user-select: none">
        <div style="display: flex; justify-content: space-between; width: 100%">
          <el-form-item label="用户组名" prop="userGroup">
            <el-select
              v-model="orderModel.userGroup"
              class="center-placeholder"
              :filterable="isFilter"
              clearable
              placeholder="请选择"
              style="width: 150px"
              @change="
                () => {
                  orderModel.username = ''
                  dataDictionary.username = []
                }
              "
              @visible-change="
                (visible) => {
                  isFilter = visible
                  getUserGroup(visible, '用户组')
                }
              "
              @clear="
                () => {
                  orderModel.userGroup = ''
                  orderModel.username = ''
                  dataDictionary.userGroup = []
                  dataDictionary.username = []
                }
              "
            >
              <el-option v-for="(item, index) in dataDictionary.userGroup" :key="index" :value="item" />
            </el-select>
          </el-form-item>
          <el-form-item label="用户名" prop="username">
            <el-select
              v-model="orderModel.username"
              class="center-placeholder"
              :filterable="isFilter"
              clearable
              placeholder="请选择"
              style="width: 150px"
              @visible-change="
                (visible) => {
                  isFilter = visible
                  getUserGroup(visible, '用户')
                }
              "
              @clear="
                () => {
                  orderModel.username = ''
                  dataDictionary.username = []
                }
              "
            >
              <el-option v-for="(item, index) in dataDictionary.username" :key="index" :label="item[1]" :value="item[0]" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="处理意见" prop="orderHandleOpinion" style="width: 100%">
          <div style="display: flex; flex: 1; align-items: center; justify-content: center; margin-bottom: 15px; margin-top: 5px">
            <el-input
              v-model="orderModel.orderHandleOpinion"
              style="font-size: 16px; width: 100%"
              type="textarea"
              :autosize="{ maxRows: 10, minRows: 5 }"
              resize="none"
              placeholder="请输入……"
              maxlength="100"
              show-word-limit
            />
          </div>
        </el-form-item>
        <el-form-item style="flex: none; margin-left: auto; margin-right: 5px">
          <div style="display: flex; justify-content: flex-end; gap: 10px; flex-wrap: nowrap">
            <el-button type="primary" @click="orderModel.orderHandleOpinion = ''">清空</el-button>
            <el-button type="primary" @click="createTicket">确认</el-button>
            <el-button
              type="primary"
              @click="
                () => {
                  dialogVisibleOrder = false
                  // 清空数据模型
                  orderModel.value.system_name = ''
                  orderModel.value.eventId = ''
                  orderModel.value.userGroup = ''
                  orderModel.value.username = ''
                  orderModel.value.orderHandleOpinion = ''
                }
              "
              >取消</el-button
            >
          </div>
        </el-form-item>
      </el-form>
    </el-dialog>
  </div>
</template>

<style scoped>
/* 表格容器父容器样式 */
.item-page-container {
  display: flex;
  height: calc(100vh - 40px - 32px - 220px); /* 减去header高度(40px)、main padding(32px)和搜索栏高度(约220px) */
  flex-direction: column;
  box-sizing: border-box;
  position: relative; /* 添加相对定位,用于切换聚合模式时遮罩层定位 */
  overflow: hidden; /* 防止溢出 */
  background: #ffffff;
  border-radius: 12px;
  border: 1px solid #e2e8f0;
  padding: 14px 18px;
  margin-top: 12px;
}

/* 表格容器样式：固定高度容器，由 el-table 内部 body 区域滚动（表头固定） */
.table-container {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  padding: 10px 0;
  position: relative; /* 添加相对定位,用于切换聚合模式时遮罩层定位 */
}

/* el-table 使用计算出的固定像素高度，内部滚动，避免模式切换时高度跳动 */
.table-container :deep(.el-table) {
  flex: 0 0 auto;
  min-height: 0;
}

/* 空白行（虚拟滚动占位行）样式 */
:deep(.el-table__body tr.spacer-row) {
  pointer-events: none;
}

:deep(.el-table__body tr.spacer-row td) {
  padding: 0 !important;
  border: none !important;
  background: transparent !important;
}

/* 隐藏占位行中的复选框 */
:deep(.el-table__body tr.spacer-row .el-checkbox) {
  visibility: hidden !important;
}

/* 关键修复：强制统一聚合模式子节点的内容高度，与非聚合模式保持一致 */
:deep(.el-table__body tr[class*="el-table__row--level"] .cell) {
  height: 32px !important;
  line-height: 32px !important;
  overflow: hidden;
}

/* 确保子节点行内的所有元素高度一致 */
:deep(.el-table__body tr[class*="el-table__row--level"] td) {
  height: 33px !important;
}

/* 告警图形样式 - 闪烁由 JS setInterval 驱动，transition 仅用于快速平滑 opacity 变化 */
.severity-indicator {
  display: inline-block;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  vertical-align: middle;
  transition: opacity 0.15s ease;
  margin: 5px 0;
}

/* 小号告警指示器 - 用于el-tag内 */
.severity-indicator-small {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  margin-right: 5px;
  transition: opacity 0.15s ease;
}

/* 严重告警闪烁：通过 CSS 变量驱动，避免每 500ms 触发整表重新渲染 */
.severity-blink {
  opacity: var(--blink-opacity, 1);
}
/* 告警状态颜色 */
.status-unprocessed {
  color: #909399; /* 未处理 - 蓝色 */
  background-color: transparent !important;
}
.status-closed {
  color: #67c23a; /* 已处理 - 绿色 */
  background-color: transparent !important;
}
.status-assigned {
  color: #e6a23c; /* 已分配 - 黄色 */
  background-color: transparent !important;
}
.status-suspended {
  color: #f56c6c; /* 已挂起 - 红色 */
  background-color: transparent !important;
}
.status-default {
  color: #909399; /* 默认状态 - 灰色 */
  background-color: transparent !important;
}
/* 表格行样式 - 添加严重告警行的特殊样式 */
:deep(.el-table__body tr) {
  transition: background-color 0.3s ease;
  position: relative;
}

/* 严重告警行样式 - 左侧红色边框 */
:deep(.el-table__body tr.row-critical) {
  border-left: 3px solid #dc2626;
}

/* 重要告警行样式 - 左侧橙色边框 */
:deep(.el-table__body tr.row-major) {
  border-left: 3px solid #ea580c;
}

/* 一般告警行样式 - 左侧黄色边框 */
:deep(.el-table__body tr.row-warning) {
  border-left: 3px solid #f59e0b;
}

/* 普通告警行样式 - 左侧蓝色边框 */
:deep(.el-table__body tr.row-info) {
  border-left: 3px solid #0ea5e9;
}

/* 严重告警行hover时显示红色背景 */
:deep(.el-table__body tr.row-critical:hover > td) {
  background-color: #fef2f2 !important;
}

/* 表格行hover样式 - 非严重告警保持原样 */
:deep(.el-table__body tr:not(.row-critical):hover > td) {
  background-color: inherit !important;
}

/* 操作列按钮样式 */
.operation-buttons {
  display: flex;
  gap: 2px;
  white-space: nowrap;
  align-items: center;
}

.operation-buttons :deep(.el-button) {
  padding: 5px 8px;
  margin: 0;
}

/* 级别标签样式 - 使用flex布局实现完美垂直居中 */
.severity-tag :deep(.el-tag__content) {
  display: inline-flex;
  align-items: center;
  gap: 0;
}

/* 模态框title标题颜色 */
:deep(.el-dialog__title) {
  user-select: none;
  color: #409eff; /* 可以根据需要调整颜色值 */
}

/* 关闭按钮告警模态框样式 */
:deep(.el-dialog__header) {
  border-bottom: 1px solid #dcdfe6;
  margin-bottom: 0;
}

:deep(.el-dialog__body) {
  padding-top: 20px;
}

:deep(.el-textarea__inner) {
  border-color: #409eff;
}

/* 禁止表头文本选中 */
:deep(.el-table__header-wrapper th) {
  user-select: none;
}
/* 设置表头字体颜色为黑色 */
:deep(.el-table__header-wrapper th .cell) {
  font-size: 13px;
}

/* 设置每页条数选项文本居中 */
:deep(.el-select-dropdown__item) {
  text-align: center;
}

/* 设置每页条数选项文本居中 */
:deep(.el-select__wrapper) {
  text-align: center;
}
/*输入框内容居中显示*/
.centerPlaceholder :deep(.el-input__inner) {
  text-align: center;
}
.centerPlaceholder :deep(.el-input__inner)::placeholder {
  text-align: center;
}
/* 下拉框光标居中 */
.centerPlaceholder :deep(.el-select__wrapper) {
  justify-content: center;
}

.centerPlaceholder :deep(.el-select__selected-item) {
  text-align: center;
  width: 100%;
}

.centerPlaceholder :deep(.el-select__input) {
  text-align: center !important;
  width: 100%;
}

.centerPlaceholder :deep(.el-select__input.is-focus) {
  text-align: center !important;
}

/* 自定义展开列样式 */
.expand-column {
  display: flex;
  justify-content: center;
  align-items: center;
  height: 80%;
  cursor: pointer;
}

.expand-btn {
  transition: all 0.3s ease;
  border: 1px solid #dcdfe6;
}

.expand-btn:hover {
  background-color: #ecf5ff;
  border-color: #409eff;
}

.expand-btn.expanded {
  background-color: #409eff;
  border-color: #409eff;
  color: white;
}

.empty-expand {
  width: 20px;
  height: 20px;
}

/* 隐藏默认的展开图标 */
:deep(.el-table__expand-icon) {
  display: none !important;
}

/* 聚合模式下根节点序号样式 */
.root-node-index {
  background-color: #409eff !important;
  color: white !important;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: bold;
}
/* 全局加载遮罩样式：轻量半透明磨砂 + 紧凑卡片 */
.global-loading-overlay {
  position: absolute;
  inset: 0;
  z-index: 1000;
  display: flex;
  justify-content: center;
  align-items: center;
  background-color: rgba(248, 250, 252, 0.94);
  backdrop-filter: blur(4px);
  border-radius: 8px;
}

.loading-content {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 22px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.12);
}

.loading-spinner {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 3px solid #dbeafe;
  border-top-color: #409eff;
  animation: mode-spin 0.8s linear infinite;
}

@keyframes mode-spin {
  to {
    transform: rotate(360deg);
  }
}

.loading-texts {
  display: flex;
  flex-direction: column;
  gap: 3px;
  text-align: left;
}

.loading-title {
  font-size: 14px;
  font-weight: 600;
  color: #1e293b;
  line-height: 1.3;
  user-select: none;
}

.loading-subtitle {
  font-size: 12px;
  color: #94a3b8;
  line-height: 1.3;
  user-select: none;
}

.mode-fade-enter-active,
.mode-fade-leave-active {
  transition: opacity 0.18s ease;
}

.mode-fade-enter-from,
.mode-fade-leave-to {
  opacity: 0;
}
:deep(.el-dropdown-menu__item.isActive) {
  color: #409eff !important;
  font-weight: bold !important;
}

/* SVG图标样式 - 与样例HTML保持一致 */
.icon-svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.icon-svg.sm {
  width: 14px;
  height: 14px;
}

.icon-svg.lg {
  width: 18px;
  height: 18px;
}

/* 刷新按钮样式优化 */
.refresh-btn {
  padding: 0 10px;
  min-width: auto;
}

.refresh-btn :deep(.el-icon) {
  margin-right: 0;
}

/* 导出按钮样式优化 */
.export-btn {
  padding: 0 10px;
  min-width: auto;
}

/* 批量关闭按钮样式优化 */
.batch-close-btn {
  padding: 0 10px;
  min-width: auto;
}

/* 告警内容单元格样式 - 左对齐并支持溢出省略 */
.alarm-content-cell {
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  width: 100%;
}

/* ==================== 聚合模式表格样式优化 ==================== */
.selected-count-tip {
  position: absolute;
  left: 100%;
  top: 50%;
  transform: translateY(-50%);
  margin-left: 10px;
  font-size: 12px;
  color: #2563eb;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  padding: 1px 8px;
  border-radius: 10px;
  user-select: none;
  white-space: nowrap;
  pointer-events: none;
  z-index: 1;
}

/* 自定义多选列 */
:deep(.agg-select-column .cell) {
  padding: 0 !important;
  display: flex;
  align-items: center;
  justify-content: center;
}

:deep(.agg-select-column .el-checkbox) {
  margin-right: 0;
  height: auto;
}

:deep(.el-table__body .el-checkbox) {
  height: auto;
}

/* 聚合根节点行 */
:deep(.el-table__body tr.aggregate-root-row > td) {
  background: #f8fafc;
  border-top: 1px solid #e2e8f0;
  border-bottom: 1px solid #e5e7eb;
  font-weight: 600;
  color: #1e293b;
}

:deep(.el-table__body tr.aggregate-root-row > td:first-child) {
  box-shadow: inset 3px 0 0 #409eff;
}

:deep(.el-table__body tr.aggregate-root-row:hover > td) {
  background: #eff6ff !important;
}

/* 聚合子项行 */
:deep(.el-table__body tr.aggregate-child-row > td) {
  background: #ffffff;
  font-size: 12.5px;
  color: #475569;
  border-bottom: 1px solid #f1f5f9;
}

:deep(.el-table__body tr.aggregate-child-row > td:first-child) {
  box-shadow: inset 3px 0 0 #e2e8f0;
}

:deep(.el-table__body tr.aggregate-child-row.row-critical > td:first-child) {
  box-shadow: inset 3px 0 0 #dc2626;
}

:deep(.el-table__body tr.aggregate-child-row.row-major > td:first-child) {
  box-shadow: inset 3px 0 0 #ea580c;
}

:deep(.el-table__body tr.aggregate-child-row.row-warning > td:first-child) {
  box-shadow: inset 3px 0 0 #f59e0b;
}

:deep(.el-table__body tr.aggregate-child-row.row-info > td:first-child) {
  box-shadow: inset 3px 0 0 #0ea5e9;
}

:deep(.el-table__body tr.aggregate-child-row:hover > td) {
  background: #f8fafc !important;
}

/* 根节点展开按钮（小号轻量样式） */
.expand-btn {
  width: 20px;
  height: 20px;
  min-height: 20px;
  padding: 0;
  border: 1px solid #dbe3ec;
  background: #ffffff;
  color: #409eff;
  box-shadow: none;
  transition: all 0.2s ease;
}

.expand-btn:hover {
  background: #ecf5ff;
  border-color: #a0cfff;
  color: #409eff;
}

.expand-btn.expanded {
  background: #409eff;
  border-color: #409eff;
  color: #ffffff;
}

.expand-btn.is-loading-icon {
  opacity: 0.75;
}

.expand-btn :deep(.el-icon) {
  font-size: 10px;
}

/* 子项缩进与连接线 */
.child-indent {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
}

.child-indent::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 0;
  bottom: 0;
  width: 1px;
  background: #e2e8f0;
}

.child-dot {
  position: relative;
  z-index: 1;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #cbd5e1;
  box-shadow: 0 0 0 2px #ffffff;
}

/* 根节点子项数量徽标 */
.root-count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: linear-gradient(135deg, #409eff, #2563eb);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  box-sizing: border-box;
}

.child-index {
  font-size: 12px;
  color: #94a3b8;
}

.root-alarm-content {
  color: #1e293b;
  font-weight: 600;
}

.child-alarm-content {
  padding-left: 2px;
}

.root-placeholder {
  color: #94a3b8;
}

/* 加载更多占位行 */
:deep(.el-table__body tr.load-more-row > td) {
  background: #f8fafc;
  padding: 0 !important;
  border-bottom: 1px solid #eef2f7;
}

:deep(.el-table__body tr.load-more-row:hover > td) {
  background: #f1f5f9 !important;
}

.load-more-row-inner {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
}

.load-more-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #64748b;
  font-size: 12px;
  user-select: none;
  line-height: 1.2;
}

.load-more-icon {
  font-size: 14px;
  color: #409eff;
}

/* ==================== 聚合展开子项面板（内部独立滚动） ==================== */
:deep(.aggregate-expand-column) {
  width: 1px !important;
  padding: 0 !important;
  border-right: none !important;
}

:deep(.aggregate-expand-column .cell) {
  display: none;
}

:deep(.el-table__expanded-cell) {
  padding: 0 !important;
  background: #f8fafc;
}

.aggregate-children-panel {
  padding: 8px 16px 12px 24px;
  box-sizing: border-box;
}

.children-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 8px;
}

.children-panel-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
  user-select: none;
}

.children-panel-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.children-panel-count {
  font-size: 12px;
  color: #64748b;
  user-select: none;
}

.children-scroll {
  max-height: 360px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  overflow: hidden;
}

.children-scroll :deep(.el-scrollbar__wrap) {
  max-height: 360px;
  overscroll-behavior: contain;
  overflow-x: auto;
}

.children-scroll :deep(.el-scrollbar__bar) {
  opacity: 1;
  z-index: 5;
}

.children-scroll :deep(.el-scrollbar__bar.is-horizontal) {
  height: 6px;
  left: 4px;
  right: 4px;
  bottom: 2px;
}

.children-scroll :deep(.el-scrollbar__bar.is-vertical) {
  width: 6px;
  top: 4px;
  bottom: 4px;
  right: 2px;
}

.children-scroll :deep(.el-scrollbar__thumb) {
  background-color: rgba(100, 116, 139, 0.35);
  border-radius: 3px;
  opacity: 1;
  transition: background-color 0.2s ease;
}

.children-scroll :deep(.el-scrollbar__thumb:hover) {
  background-color: rgba(100, 116, 139, 0.55);
}

/* 聚合模式切换开关：紧凑样式，避免视觉突兀 */
.aggregate-switch {
  --el-switch-on-color: #409eff;
  --el-switch-off-color: #cbd5e1;
  font-weight: 500;
}

.aggregate-switch :deep(.el-switch__core) {
  min-width: 52px !important;
  height: 22px;
  line-height: 22px;
  border-radius: 11px;
}

.aggregate-switch :deep(.el-switch__action) {
  width: 16px;
  height: 16px;
}

.aggregate-switch :deep(.el-switch__inner) {
  font-size: 11px;
  line-height: 20px;
}

.children-table {
  width: 100%;
  min-width: 1400px;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 12.5px;
  color: #475569;
}

.children-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: #f1f5f9;
  color: #64748b;
  font-weight: 600;
  font-size: 12px;
  padding: 8px 6px;
  text-align: center;
  border-bottom: 1px solid #e2e8f0;
  white-space: nowrap;
  user-select: none;
}

.children-table thead th.col-alarm {
  text-align: left;
  padding-left: 10px;
}

.children-table tbody td {
  padding: 6px;
  text-align: center;
  vertical-align: middle;
  border-bottom: 1px solid #f1f5f9;
}

.children-table tbody tr:last-child td {
  border-bottom: none;
}

.children-table td.col-alarm {
  text-align: left;
  padding-left: 10px;
}

.children-table td.col-check {
  padding-left: 0;
  padding-right: 0;
}

.children-table td.col-check .el-checkbox {
  margin-right: 0;
  height: auto;
}

.children-table td.col-index {
  color: #94a3b8;
}

.children-table td.col-object .el-button {
  margin: 0;
}

.children-table td.col-op .el-button {
  padding: 4px 6px;
  margin: 0;
}

.children-table .text-ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.children-data-row td {
  background: #ffffff;
  transition: background-color 0.2s ease;
}

.children-data-row:hover td {
  background: #f8fafc;
}

.children-data-row.row-critical td:first-child {
  box-shadow: inset 3px 0 0 #dc2626;
}

.children-data-row.row-major td:first-child {
  box-shadow: inset 3px 0 0 #ea580c;
}

.children-data-row.row-warning td:first-child {
  box-shadow: inset 3px 0 0 #f59e0b;
}

.children-data-row.row-info td:first-child {
  box-shadow: inset 3px 0 0 #0ea5e9;
}

.children-load-more-row td {
  padding: 10px 0 !important;
  text-align: center;
  background: #f8fafc;
}

/* 搜索结果高亮样式 - v-html 渲染的内容需要用 :deep 穿透 scoped */
:deep(.search-highlight) {
  background-color: #fef08a;
  color: #854d0e;
  padding: 1px 2px;
  border-radius: 2px;
  font-weight: inherit;
}
</style>
