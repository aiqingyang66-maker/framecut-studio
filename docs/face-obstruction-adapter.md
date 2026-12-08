# 挡脸检查数据接口

质量检查可以打开带时间的人脸框 JSON。自动人脸检测可将结果按同一格式传给 `faceReviewDataSchema` 和 `reviewFaceObstructions(project, data)`。

- 版本为 `1`。每个资产用工程内的 `assetId`（UUID）标识。与工程 JSON 中 `assets[].id` 一致。
- 资产的 `width` 和 `height` 对应校正旋转和像素宽高比后的直立图像尺寸。
- `frames` 按 `time` 严格递增。时间为原素材秒数，从素材起点计算。
- `boxes` 的 `x`、`y` 是左上角，`width`、`height` 是尺寸。四个量分别以直立图像宽、高归一化，范围为 0 到 1。检测到零张脸的帧用空数组，跳过的帧不写入。
- 建议按固定频率采样，转场或脸部移动快的片段提高采样频率。审核只比较采样帧中的可见字幕和包装边界，单个图层覆盖人脸框面积达到 15% 时报告。结果按裁剪范围、播放速度和画布留黑区域换算，可点击定位。

测试数据位于 `tests/fixtures/review-faces.json`。
