/** Product plans shown in the cloud console and the platform operator console. */
export const PLANS = {
  trial: {
    id: "trial",
    name: "试用版",
    seats: 5,
    days: 14,
    price: "免费试用",
    features: ["全部功能", "14 天试用", "5 个成员名额"],
  },
  standard: {
    id: "standard",
    name: "标准版",
    seats: 20,
    days: 365,
    price: "按年报价",
    features: ["团队库存与录入", "项目仓库 3D", "20 个成员名额"],
  },
  pro: {
    id: "pro",
    name: "专业版",
    seats: 50,
    days: 365,
    price: "按年报价",
    features: ["标准版全部功能", "50 个成员名额", "优先支持与备份演练"],
  },
  custom: {
    id: "custom",
    name: "定制版",
    seats: 100,
    days: 365,
    price: "定制报价",
    features: ["独立部署评估", "定制名额与培训", "专属支持"],
  },
};
export const PLAN_LIST = Object.values(PLANS);
export const planOf = (id) => PLANS[id] || PLANS.trial;
export const isPlan = (id) => Object.hasOwn(PLANS, id);
