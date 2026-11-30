# 盧琴樹地區導購（geo redirect）

依訪客 IP 國家導到對應官網。給網紅業配使用：一個短網址即可同時照顧台灣與港澳。

## 目前活動

- 2027 金羊春序：https://luchinshu.github.io/go/2027/

規則：

- 香港（HK）或澳門（MO）→ https://www.luchinshu-hk.com/HK27
- 台灣（TW）與其他地區，以及偵測失敗／逾時 → https://www.luchinshu.com/2027year
- 進來的查詢參數（`utm_*`、`fbclid` 等）會帶到目的地
- `?region=hk` 或 `?region=tw` 僅供測試，不會傳到目的地

偵測方式：瀏覽器先讀 [Cloudflare trace](https://www.cloudflare.com/cdn-cgi/trace) 的 `loc=`，失敗再改查 [geojs](https://get.geojs.io/v1/ip/country.json)。整體超過約 1.5 秒就預設導向台灣站。

## 新增活動

1. 在 `campaigns.js` 加上活動代碼與兩個目的地網址。
2. 複製 `2027/index.html` 到 `<活動代碼>/index.html`，並改好 `<noscript>` 與手動連結。
3. 公開網址即為 `https://luchinshu.github.io/go/<活動代碼>/`。

本機測試：`node --test go/router.test.mjs`（請在 repo 根目錄執行時改成對應路徑）。
