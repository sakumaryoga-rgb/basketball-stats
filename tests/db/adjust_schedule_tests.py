import sys
s=sys.stdin.read()
s=s.replace("$l$チームB: 自チームの行だけ見える$l$, $e$bbbbbbbb-0000-0000-0000-000000000000$e$","$l$チームB: 権限がないので自チームの行も見えない$l$, $e$none$e$")
sys.stdout.write(s)
