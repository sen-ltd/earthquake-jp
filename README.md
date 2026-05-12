# earthquake-jp

日本周辺で起きた地震を **USGS の GeoJSON feed** から取得して、Leaflet マップ上にリアルタイム表示するブラウザツール。**マグニチュードで円サイズ、深さで色** (浅い赤 → 深い青)。5 分おきに自動更新。

![earthquake-jp の画面: 日本列島を中心にした暗色のマップに、過去 7 日間 M2.5 以上の地震 15 件がエピセンターの円として描画されている。表面付近 (0-30km) の地震は赤、中浅 (70km 前後) は黄〜緑、深い地震は青。下部に凡例 (深さ 0-700km / 大きさ M3-M9) と件数 15 / 最大マグニチュード M5.0 / 平均 M4.55 / 直近 21 時間前 のスタッツが並ぶ](./assets/screenshot.png)

🌐 **Demo**: https://sen.ltd/portfolio/earthquake-jp/

## ローカル起動

```sh
npm run serve        # python3 -m http.server 8090
# open http://localhost:8090
```

オフライン環境では Leaflet 本体と CARTO のダークタイル (どちらも CDN ロード) が落ちないのでネットワークが必要。

## 何をしているか

1. **USGS FDSN event service** に GeoJSON クエリを発行 (`/fdsnws/event/1/query?format=geojson&minlatitude=24&maxlatitude=46&minlongitude=122&maxlongitude=148&...`)
2. レスポンスは `FeatureCollection`、各 `Feature.geometry.coordinates = [lon, lat, depth_km]`、`Feature.properties.mag / .time / .place / .url`
3. 日本周辺 bbox で再フィルタ (サーバ側でも絞っているが防御的に)
4. 各エピセンターを Leaflet の `circleMarker` でプロット — radius は `magnitudeToRadius(mag)`、color は `depthToColor(depth_km)`
5. ステータス行に件数・最大・平均・直近時刻を表示
6. 5 分おきに同じクエリを再発行 (auto-refresh)

## なぜ USGS で、JMA ではないか

気象庁 (JMA) は国内発生地震を最も網羅的に持っているが、**ブラウザから直接叩ける公開 GeoJSON エンドポイント** がない (XML/JSON 提供は政府公開データ経由、CORS は基本オフ)。USGS の `earthquake.usgs.gov/fdsnws/` は:

- **CORS が有効** (`Access-Control-Allow-Origin: *`)
- **auth 不要** (rate-limit はあるが、5 分間隔 polling 程度なら無問題)
- **GeoJSON で直接返ってくる** ので fetch 1 回でブラウザ側で完結
- **5-10 分の遅延** で更新されるので、リアルタイム観察には十分

国内発生だけを狙うと M2 以下が抜けたりするが、本ツールの目的が「日本周辺の最近の地震を一目で見る」なら USGS の M2.5+ で実用上問題ない。完全な国内 catalog が欲しいなら気象庁の防災情報 XML (P2P 地震情報など) を経由する別ツールが必要。

## 純粋ロジックの分離

`quakes.js` は DOM・Leaflet 非依存:

- `buildFeedUrl(hours, minMag, nowMs?)` — FDSN クエリ URL 生成。`nowMs` がパラメータ化されていてテスト可能
- `magnitudeToRadius(mag)` — マグニチュード → 円半径 (M1 → 3px、M9 → 38px、M9+ は clamp)
- `depthToColor(km)` — 深さ → CSS hex (0/30/70/150/300/700 km の anchor で linear interp、超浅赤 → スラブ深青)
- `featureToRow(feature)` — USGS GeoJSON Feature → 平坦な `{id, lat, lon, depth, mag, time, place, url}`
- `filterToJp(rows)` / `filterByWindow(rows, hours, nowMs?)` — bbox / 時間窓フィルタ
- `statsFromRows(rows)` — count / maxMag / avgMag / mostRecentTime
- `formatRelativeJa(ms, nowMs?)` — "30 分前" / "3 時間前" / "M/D HH:mm" の閾値別表記

`script.js` は Leaflet と fetch loop だけを持ち、上記関数を組み合わせて使う。

## テスト

```sh
npm test
```

17 ケース、テストフレームワーク不要 (`node --test`)。USGS API はテストでは叩かず、合成 Feature と注入 `nowMs` で全パスをカバー:

- `buildFeedUrl` — bbox / minmagnitude / 時間窓パラメータの形
- `magnitudeToRadius` — linear-in-magnitude スロープ、M9 clamp、null/負の handling
- `depthToColor` — anchor 値の正確性、補間、null/負の handling
- `featureToRow` — GeoJSON 平坦化、malformed input → null
- `filterToJp` — bbox 境界 (inclusive)
- `filterByWindow` — 過去時刻 / null time
- `statsFromRows` — 空入力 / 集計
- `formatRelativeJa` — 「分前 / 時間前 / 絶対」境界、未来時刻、null

## やらなかったこと

- **WebSocket / SSE による push 更新** — USGS は両方非対応。5 分 polling で十分
- **過去 30 日以上の長期データ** — `windowHours` 上限は 720 (30 日) に制限。それ以上は USGS Catalog の bulk download を別途
- **詳細波形 / 震源メカニズム解** — クリック → USGS イベントページに遷移して見てもらう (popup 内の "USGS 詳細 →" リンク)
- **地震アラート (新規発生通知)** — refresh のたびに前回との差分を取って push 通知、までは未実装

## ライセンス

MIT — see [LICENSE](./LICENSE).

<!-- sen-publish:links -->
## Links

- 🌐 Demo: https://sen.ltd/portfolio/earthquake-jp/
- 📝 記事: https://qiita.com/sen-ltd/items/abed158bf83cf038cd8a
- 📝 dev.to: https://dev.to/sendotltd/a-real-time-earthquake-map-for-japan-in-300-lines-of-javascript-usgs-geojson-leaflet-4oeh
<!-- /sen-publish:links -->
