# 岩性贴图来源及使用条件

逐岩性来源与格式见 [rock-material-library.json](../geo-texture-app/src/config/rock-material-library.json)。纯数字为 GeoDIL 条目编号，对应 `https://geodil.dperkins.org/h/<编号>.html`。程序将样本照片处理为可平铺基色，并估算凹凸和粗糙度。

| 来源 | 配置项 | 许可 |
| --- | --- | --- |
| GeoDIL | 33 个数字编号条目，包括 Sandstone、Granite、Clay、Gravel | 本包采用的 33 个条目均逐页核对为 CC0。来源站另有采用其他条款的图片，扩充贴图库时需查看对应条目。[GeoDIL 版权说明](https://geodil.dperkins.org/copyright.html) |
| USGS | RockSalt | 来源页标为公有领域。[Salt, Sodium, Chlorine](https://www.usgs.gov/media/images/salt-sodium-chlorine-0) |
| Poly Haven | Sand（sand_03）、LayeredRock（quarry_wall_02）、RockFace（rock_face）、Soil（excavated_soil_wall） | CC0。[Poly Haven 许可说明](https://polyhaven.com/license) |

GeoDIL 条目页保留摄影师、馆藏和原始图片信息。替换来源时同步更新材料配置及许可记录。
