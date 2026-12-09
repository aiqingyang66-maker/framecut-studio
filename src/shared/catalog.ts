export const groups = [
 ['感知理解', [['语音识别','本地模型','whisper.cpp'],['逐字对时间','内置功能','带时间标记的 VTT'],['台词理解','主 agent','读取台词'],['画面理解','主 agent','素材帧 / 合成帧'],['视频理解','主 agent','分时取帧'],['镜头切分','内置功能','候选切点'],['画面质量检查','内置功能','亮度 / 边缘'],['人脸识别','',''],['说话人识别','',''],['音乐听感','',''],['人物跟踪','','']]],
 ['素材管理',[['素材档案','内置功能','工程素材与台词'],['人物库','',''],['素材搜索','内置功能','名称 / 台词'],['人名、节目名清单','内置功能','工程专名规则 / 批量校对']]],
 ['联网检索',['音效检索','图片检索','视频素材检索','配乐检索','资料检索'].map(n=>[n,'',''])],
 ['AI 生成',['视频生成','图像生成与编辑','语音合成与声音克隆','音乐生成','音效生成','数字人','3D 生成'].map(n=>[n,'',''])],
 ['剪辑处理',[['剪辑、变速、转场','内置功能','剪辑 / 变速 / 黑白场'],['调色滤镜','内置功能','四种色彩模式'],['响度统一','内置功能','FFmpeg loudnorm'],['跟拍剪辑','内置功能','瞬态重音候选'],['剪口修整','内置功能','静音候选'],['人像抠像','',''],['人声分离','',''],['降噪与增强','内置功能','FFmpeg'],['超分与补帧','内置功能','常规放大 / 运动补帧'],['画面修复','',''],['代码处理素材','','']]],
 ['画面包装',[['花字、贴纸、人名条','内置功能','文字 / 标签 / 箭头'],['自由画','',''],['代码动画','',''],['镜头运动','内置功能','中心推拉 · 首尾倍率'],['字幕','内置功能','导入 / 渲染']]],
 ['质量检查',[['卡点核对','内置功能','句首与音效时间差'],['版面检查','主 agent','合成帧复核'],['挡脸检查','',''],['字幕校对','主 agent','按行校对']]],
] as [string,string[][]][]

export const names=groups.flatMap(([,rows])=>rows.map(r=>r[0]))
export const capId=(name:string)=>'cap'+String(names.indexOf(name)+1).padStart(2,'0')
export const native:Record<string,[string,string,boolean,'wav'|'mp4'|'report']>={
 cap01:['asr','SenseVoice 选区转录',true,'report'],cap08:['identify','YuNet / SFace 本机人物匹配',true,'report'],cap09:['speaker','CAMPPlus 片段声纹',true,'report'],
 cap10:['clap','CLAP 英文标签相似度（用 | 分隔）',true,'report'],cap11:['track','短时人脸框跟踪',true,'report'],
 cap13:['gallery','本机人物库（空指令列出，姓名登记，删除:姓名）',false,'report'],cap23:['tts','Windows 语音合成（不克隆）',false,'wav'],cap24:['music','程序旋律合成',false,'wav'],cap25:['sfx','程序提示音',false,'wav'],
 cap33:['matte','U²-Net 人像绿幕小样',true,'mp4'],cap34:['stems','Spleeter 人声分离',true,'wav'],
 cap37:['repair','局部修补 x1,y1,x2,y2',true,'mp4'],cap38:['process','安全处理：水平翻转 / 垂直翻转 / 旋转90 / 黑白',true,'mp4'],cap46:['facecheck','选区挡脸检查 x1,y1,x2,y2',true,'report'],cap40:['draw','文字图形模板',false,'mp4'],cap41:['motion','动画模板（不执行任意代码）',false,'mp4'],
}
export const deriveCaps:Record<string,string>={cap30:'normalize',cap35:'denoise',cap36:'upscale'}

export const scans:Record<string,'audio'|'video'>={cap06:'video',cap07:'video',cap31:'audio',cap32:'audio'}
