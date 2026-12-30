// 收到的页面参数只能选择主题和编号。提示可编辑，发送时仍走普通会话，工具权限由后端决定。
const topics = [
  { key: 'seoArticle', prompts: seoPrompts },
  { key: 'seriesId', label: '试试管理专栏', prompts: seriesPrompts },
  { key: 'albumId', label: '试试管理相册', prompts: albumPrompts }
];

export const promptLinks = topics.filter(t => t.label).map(({ key, label }) => ({
  label, href: '/admin/ai?' + key + '=new'
}));

export function welcomePrompts(query) {
  for (const { key, label, prompts } of topics) {
    const id = query.get(key);
    if ((label && id === 'new') || (/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)))) return prompts(id);
  }
  return null;
}

// 找出空书名号、引号和待补全的照片编号，跳过已有的相册或专栏编号。
export function promptCursor(text) {
  const slot = text.search(/[」》]|#(?!\d)/);
  if (slot === -1) return text.length;
  return text[slot] === '#' ? slot + 1 : slot;
}

function seoPrompts(seoId) {
  return {
    topic: 'seo', title: '文章 #' + seoId + ' 的 SEO',
    hint: '使用已保存的内容。选择提示后，可修改消息再发送。',
    prompts: [
      ['read_article_seo', '查看设置', '查看文章 #' + seoId + ' 的 SEO 设置。'],
      ['audit_article_seo', '检查 SEO', '请检查文章 #' + seoId + ' 的 SEO，只给建议。'],
      ['update_article_seo', '优化标题和描述', '请优化文章 #' + seoId + ' 的 SEO 标题和描述并保存。'],
      ['reset_article_seo', '恢复自动文案', '把文章 #' + seoId + ' 的 SEO 文本恢复自动。']
    ]
  };
}

function seriesPrompts(id) {
  const series = id === 'new' ? '专栏「」' : '专栏 #' + id;
  const subject = id === 'new' ? series : series + ' ';
  return {
    topic: 'series', title: id === 'new' ? '管理专栏' : '管理' + series,
    hint: '选择提示，补全「专栏名」或《文章标题》后发送。',
    prompts: [
      ['list_series', '查看全部', '列出我的所有专栏。'],
      ['read_series', '查看文章', '查看' + subject + '的文章和顺序。'],
      ['create_series', '新建专栏', '新建专栏「」。'],
      ['set_article_series', '加入专栏', '把文章《》加入' + series + '。'],
      ['remove_series_articles', '移出专栏', '把文章《》从' + subject + '移出。'],
      ['rename_series', '修改名称', '把' + subject + '改名为「」。'],
      ['move_series_article', '移动文章', '把' + subject + '里的文章《》移到第 1 位。'],
      ['reorder_series', '调整顺序', '把' + subject + '按《》、《》、《》的顺序排列。'],
      ['delete_series', '删除专栏', '删除' + series + '，保留其中的文章。']
    ]
  };
}

function albumPrompts(id) {
  const album = id === 'new' ? '相册「」' : '相册 #' + id;
  const subject = id === 'new' ? album : album + ' ';
  return {
    topic: 'album', title: id === 'new' ? '管理相册' : '管理' + album,
    hint: '按提示填写「相册名」或在 # 后填照片编号。公开和删除需再次确认。',
    prompts: [
      ['list_albums', '查看全部', '列出我的所有相册。'],
      ['read_album', '查看照片', '查看' + subject + '的照片和顺序。'],
      ['create_album', '新建相册', '新建私密相册「」。'],
      ['update_album', '修改名称', '把' + subject + '改名为「」。'],
      ['update_album', '修改简介', '修改' + subject + '的简介为「」。'],
      ['set_album_cover', '设置封面', '把' + subject + '里的照片 # 设为封面。'],
      ['add_album_photos', '加入附图', '把本轮所有附图加入' + album + '。'],
      ['add_album_photos', '添加照片', '把媒体库的照片 # 加入' + album + '。'],
      ['remove_album_photos', '移出照片', '从' + subject + '中移出照片 #，保留媒体库原图。'],
      ['move_album_photo', '移动照片', '把' + subject + '里的照片 # 移到第 1 位。'],
      ['reorder_album_photos', '调整顺序', '把' + subject + '里的照片按 #、#、# 的顺序排列。'],
      ['set_photo_caption', '照片说明', '把' + subject + '里的照片 # 的说明改为「」。'],
      ['update_album', '设为公开', '把' + subject + '设为公开。'],
      ['update_album', '设为私密', '把' + subject + '设为私密。'],
      ['delete_album', '删除相册', '删除' + album + '，保留媒体库原图。']
    ]
  };
}
