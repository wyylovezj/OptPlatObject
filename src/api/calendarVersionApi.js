import axios from 'axios'

const rbacIp = window.APP_CONFIG?.RBAC_IP || '127.0.0.1'

/**
 * 12 月登录时自动校验前/后端日历库版本并写入年度版本表
 * 后端逻辑：该年份已有版本信息则跳过写入（一年只写一次），只补缺失列
 * @param {Object} data { year, frontendVersion, operator }
 * @returns {Promise<Object>} { code, message, data: { year, operator, record, written, prompt, current } }
 */
export const syncCalendarVersion = async (data = {}) => {
  const response = await axios.post(`${rbacIp}/syncCalendarVersion`, {
    year: data.year,
    frontendVersion: data.frontendVersion || '',
    operator: data.operator || '',
  })
  return response.data
}

/**
 * 保存管理员对提醒弹框的选择
 * @param {Object} data { year, operator, choice }
 *        choice: know = 知道了（下次登录继续提醒）；never = 不再提醒（该年度不再弹框）
 * @returns {Promise<Object>} { code, message, data: record }
 */
export const saveCalendarPromptChoice = async (data = {}) => {
  const response = await axios.post(`${rbacIp}/saveCalendarPromptChoice`, {
    year: data.year,
    operator: data.operator || '',
    choice: data.choice || '',
  })
  return response.data
}
