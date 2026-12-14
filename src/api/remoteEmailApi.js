/**
 * @author： 魏阳阳
 * @email： weiyangyang@cinda.com.cn
 * @desc： 远程邮件接口（访问5000端口的RBAC后端服务）
 * @date： 2026-12-14
 * @lastModifiedBy： 魏阳阳
 * @lastModifiedTime： 2026-12-14
 */
import axios from 'axios'

// 远程邮件服务地址：5000端口的RBAC后端服务
const remoteEmailIp = window.APP_CONFIG?.RBAC_IP || 'http://127.0.0.1:5000'

// 远程邮件列表接口：按邮件补发状态筛选并分页返回 remote_email 表数据
// 请求参数：{ email 可选（未补发/已补发），page 页码，page_size 每页条数 }
export const getRemoteEmailList = async (params) => {
  try {
    // 发送POST请求
    const response = await axios.post(`${remoteEmailIp}/remote_email_list`, params)
    console.log(response.data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '服务器连接失败')
  }
}

// 远程邮件发送接口：上送表格行数据（不含 id 与 remote_id），后端将对应记录邮件状态更新为已补发
export const sendRemoteEmail = async (params) => {
  try {
    // 发送POST请求
    const response = await axios.post(`${remoteEmailIp}/remote_email_send`, params)
    console.log(response.data)
    return response.data
  } catch (error) {
    throw new Error(error.response?.data?.message || '服务器连接失败')
  }
}
