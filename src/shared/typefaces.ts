export const titleFonts = {
  happy: { family: 'ZCOOL KuaiLe', file: 'ZCOOLKuaiLe-Regular.ttf', label: '站酷快乐体' },
  round: { family: 'ZCOOL QingKe HuangYou', file: 'ZCOOLQingKeHuangYou-Regular.ttf', label: '站酷庆科黄油体' },
  song: { family: 'ZCOOL XiaoWei', file: 'ZCOOLXiaoWei-Regular.ttf', label: '站酷小薇体' },
  smiley: { family: 'Smiley Sans', file: 'SmileySans-Oblique.ttf', label: '得意黑' },
  pangmen: { family: 'PangMenZhengDao', file: 'PangMenZhengDao.ttf', label: '庞门正道标题体' },
  youshe: { family: 'YouSheBiaoTiHei', file: 'YouSheBiaoTiHei.ttf', label: '优设标题黑' },
} as const

export type TitleFont = keyof typeof titleFonts
