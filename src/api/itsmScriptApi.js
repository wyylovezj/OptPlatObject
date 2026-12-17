/**
 * @author： 魏阳阳
 * @desc：ITSM 脚本执行接口（访问 RBAC 后端 /istm_scrips_list、/istm_script_exec）
 * @date： 2026-12-16
 */
import axios from 'axios'

// ITSM 脚本执行服务地址：RBAC 后端（Flask，默认 5000 端口）
const itsmScriptIp = window.APP_CONFIG?.RBAC_IP || 'http://127.0.0.1:5000'

// 脚本执行任务查询：
// script_name 为空时后端返回默认脚本 current_script；
// start_time / end_time 格式 YYYY-MM-DD HH:mm:ss，为空时后端不限制日期范围
export const getItsmScriptList = async (params = {}) => {
  try {
    const query = {}
    if (params.script_name) query.script_name = params.script_name
    if (params.start_time) query.start_time = params.start_time
    if (params.end_time) query.end_time = params.end_time
    const response = await axios.get(`${itsmScriptIp}/istm_scrips_list`, { params: query })
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '服务器连接失败')
  }
}

// 脚本名称清单查询（轻量接口）：仅返回 current_script 与 scripts_list，供下拉框展开时快速刷新选项
export const getItsmScriptNames = async (scriptName = '') => {
  try {
    const query = {}
    if (scriptName) query.script_name = scriptName
    const response = await axios.get(`${itsmScriptIp}/istm_script_names`, { params: query })
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '服务器连接失败')
  }
}

// 脚本执行：taskList 为任务数组，每项包含 task_id 与 args（执行参数）；script_name 标识这些任务所属的脚本
// 响应 status 固定 success
export const execItsmScript = async (taskList = [], scriptName = '') => {
  try {
    const payload = { task_id_list: taskList }
    if (scriptName) payload.script_name = scriptName
    const response = await axios.post(`${itsmScriptIp}/istm_script_exec`, payload)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '服务器连接失败')
  }
}
