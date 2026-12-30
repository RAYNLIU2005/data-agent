import {queryAuthorizationMinutes} from './turn-grants.js';

export const expiryNotice='本轮查询已达到 '+queryAuthorizationMinutes+' 分钟授权时限，已停止。当前结果不完整，不能作为全期合计。请在原会话重发日期范围和渠道；广告汇总可直接按期间计算，无需逐页读取。';
