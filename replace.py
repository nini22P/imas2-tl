import json
import os
import argparse

def batch_replace_json_recursive(root_folder, replacement_list):
    replace_dict = {item[0]: item[1] for item in replacement_list}
    
    count_updated = 0
    count_total = 0

    for root, dirs, files in os.walk(root_folder):
        for file in files:
            if file.lower().endswith(".json"):
                count_total += 1
                file_path = os.path.join(root, file)
                
                try:
                    with open(file_path, 'r', encoding='utf-16') as f:
                        data = json.load(f)
                    
                    modified = False
                    if "strings" in data and "translate" in data:
                        for i, original_str in enumerate(data["strings"]):
                            if original_str in replace_dict:
                                new_val = replace_dict[original_str]
                                if data["translate"][i] != new_val:
                                    data["translate"][i] = new_val
                                    modified = True
                    
                    if modified:
                        with open(file_path, 'w', encoding='utf-16', newline='\r\n') as f:
                            json.dump(data, f, ensure_ascii=False, indent=2)
                        print(f"已更新: {file_path}")
                        count_updated += 1
                    else:
                        pass
                        
                except Exception as e:
                    print(f"处理出错 [{file_path}]: {e}")

    print(f"\n处理完成！")
    print(f"总计扫描 JSON 文件: {count_total}")
    print(f"执行了修改的文件: {count_updated}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="递归替换 JSON 中的译文 (UTF-16 LE CRLF)")
    parser.add_argument("path", help="目标根目录路径")
    
    args = parser.parse_args()

    my_replacements = [
        ["春香達", "春香一行"],
        ["千早達", "千早一行"],
        ["美希達", "美希一行"],
        ["真美達", "真美一行"],
        ["響達", "响一行"],
        ["貴音達", "贵音一行"],
        ["やよい達", "弥生一行"],
        ["真達", "真一行"],
        ["雪歩達", "雪步一行"],
        ["レポーター達", "记者一行"],
        ["芸能レポーター達", "娱乐记者一行"],
        ["律子達", "律子一行"],
    ]

    if os.path.isdir(args.path):
        batch_replace_json_recursive(args.path, my_replacements)
    else:
        print(f"错误: 路径 '{args.path}' 不是有效的文件夹。")