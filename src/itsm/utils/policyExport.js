/**
 * @author： 魏阳阳
 * @desc：ITSM 网络访问关系拓扑 - 前端本地导出（CSV / Excel）
 * @date： 2026-11-24
 *
 * 说明：
 *   1. 数据已在页面本地筛选完成，导出直接使用内存中的明细，不再请求后端；
 *   2. 导出列顺序、环境中文映射、跨环境计算列与后端 /itsm/export 保持一致；
 *   3. Excel 使用项目已依赖的 SheetJS（xlsx）生成真正的 .xlsx 文件。
 */
import * as XLSX from 'xlsx'
import { envLabel } from '../constants.js'

// 导出列定义：key 为策略字段，label 为表头；env 表示编码需转中文，crossEnv 为计算列
export const EXPORT_COLUMNS = [
  { key: 'ticketId', label: 'ITSM工单号', width: 20 },
  { key: 'businessSystem', label: '业务系统', width: 18 },
  { key: 'env', label: '所属环境', width: 12, env: true },
  { key: 'accessType', label: '访问用途', width: 16 },
  { key: 'initiator', label: '访问发起方', width: 24 },
  { key: 'initiatorSystem', label: '发起方系统', width: 18 },
  { key: 'visit_ip_region', label: '发起方区域', width: 12 },
  { key: 'initiatorEnv', label: '发起方环境', width: 12, env: true },
  { key: 'responder', label: '访问响应方', width: 22 },
  { key: 'responderSystem', label: '响应方系统', width: 18 },
  { key: 'response_ip_region', label: '响应方区域', width: 12 },
  { key: 'responderEnv', label: '响应方环境', width: 12, env: true },
  { key: 'port', label: '端口/协议', width: 18 },
  { key: 'description', label: '用途描述', width: 28 },
  { key: 'crossEnv', label: '跨环境', width: 18, crossEnv: true },
]

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const MIME_CSV = 'text/csv;charset=utf-8'

function isCrossEnv(policy) {
  const from = policy.initiatorEnv
  const to = policy.responderEnv
  return Boolean(from && to && from !== to)
}

// 明细 → 导出行（表头为 key，值为转换后的文本）
export function buildExportRecords(policies) {
  return (policies || []).map((policy) => {
    const cross = isCrossEnv(policy)
    const record = {}
    EXPORT_COLUMNS.forEach((column) => {
      if (column.crossEnv) {
        record[column.label] = cross
          ? `${envLabel(policy.initiatorEnv)}→${envLabel(policy.responderEnv)}`
          : ''
        return
      }
      record[column.label] = column.env ? envLabel(policy[column.key]) : (policy[column.key] ?? '')
    })
    return record
  })
}

// 文件名：网络访问策略_{中心系统}_{环境中文}_{访问用途或“全部用途”}_{csv/xlsx}
export function buildExportFilename({ system, env, tabLabel, format }) {
  const envText = envLabel(env) || '全部环境'
  const tabText = tabLabel || '全部用途'
  const name = `网络访问策略_${system || '全部'}_${envText}_${tabText}_${format}`
  return name.replace(/[\\/:*?"<>|]/g, '_')
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

// CSV 文本（不含 BOM，下载时再补）；末尾保留换行，与后端 pandas 导出口径一致
export function buildCsvText(records) {
  const headers = EXPORT_COLUMNS.map((column) => column.label)
  const lines = [headers.map(csvCell).join(',')]
  records.forEach((record) => {
    lines.push(headers.map((label) => csvCell(record[label])).join(','))
  })
  return `${lines.join('\n')}\n`
}

function triggerDownload(content, filename, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

// 生成 xlsx 文件二进制（便于下载与测试复用）
export function buildXlsxArray(records) {
  const headers = EXPORT_COLUMNS.map((column) => column.label)
  const sheet = XLSX.utils.json_to_sheet(records, { header: headers })
  sheet['!cols'] = EXPORT_COLUMNS.map((column) => ({ wch: column.width || 16 }))
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, '网络访问策略')
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
}

/**
 * 导出当前明细
 * @param {Object} options
 * @param {Array} options.policies 已按“全局筛选 + Tab + 已选路线”过滤后的明细
 * @param {String} options.system 中心业务系统（用于文件名）
 * @param {String} options.env 环境编码（用于文件名）
 * @param {String} options.tabLabel 当前 Tab（用于文件名）
 * @param {String} options.format csv | xlsx
 * @returns {Boolean} 是否已触发下载
 */
export function exportPoliciesLocal({ policies, system, env, tabLabel, format = 'csv' }) {
  const records = buildExportRecords(policies)
  if (!records.length) return false

  const suffix = format === 'xlsx' ? 'xlsx' : 'csv'
  const filename = buildExportFilename({ system, env, tabLabel, format: suffix })

  if (suffix === 'xlsx') {
    const output = buildXlsxArray(records)
    triggerDownload(new Blob([output], { type: MIME_XLSX }), filename, MIME_XLSX)
  } else {
    // UTF-8 BOM，避免 Excel 直接打开中文乱码
    triggerDownload(`\ufeff${buildCsvText(records)}`, filename, MIME_CSV)
  }
  return true
}
