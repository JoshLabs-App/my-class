// 神学课程对所有人开放；有争议的内容单独一项、标红、只给管理员（D-545，2026-12-22 JOSHUA 取代 D-362「神学入口仅管理员」）。
// 入口占底栏正中间神学槽（2026-12-27 JOSHUA 要求放出，shell-tabs.json 改 5 槽）；课外页次级条目保留。
// 争议内容 = 争议区（各讲员立场分歧）+ 神学主题库里 contested 的主题；第三千禧年另有 TM_PAUSED，管理员也不显示。
// 不能只靠界面隐藏：00神学课的 controversy.json 要通行码才给（管理员登录后取），听到前端再按这里的判定决定显不显示。
// 管理员判定沿用现成的一份（同步后端 ADMIN_EMAIL，前端 isAdminSession()），不新建。

import { isAdminSession } from './feeds.ts';
import { sync } from './runtime.ts';

/** 这台设备上当前登录的是不是管理员：是才看得到争议内容（标红的单独一项） */
export function contestedVisible(): boolean {
  return Boolean(sync.user) && isAdminSession();
}
