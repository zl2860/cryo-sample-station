#!/bin/zsh
cd -- "${0:A:h}" || exit 1
task_node="$(command -v node)"
if [[ -z "$task_node" ]]; then
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node /opt/local/bin/node; do
    if [[ -x "$candidate" ]]; then
      task_node="$candidate"
      break
    fi
  done
fi
if [[ -z "$task_node" ]]; then
  print "未找到 Node.js，请先安装 Node.js 24，再双击此文件。"
  read -r "?按回车关闭窗口。"
  exit 1
fi
"$task_node" scripts/start-warehouse.mjs "$@"
task_status=$?
if [[ "$task_status" -ne 0 ]]; then
  read -r "?启动未完成。请将上方提示告诉我，按回车关闭窗口。"
fi
exit "$task_status"
