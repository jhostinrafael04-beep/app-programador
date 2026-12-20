const [folderStructure, setFolderStructure] = useState('');
const [targetFolder, setTargetFolder] = useState('Core');
const [newEntryName, setNewEntryName] = useState('');

const addStructureEntry = (isFolder: boolean) => {
  const clean = newEntryName.trim().replace(/^\/+|\/+$/g, '');
  if (!clean) return;
  const folderPrefix = targetFolder.trim().replace(/^\/+|\/+$/g, '');
  const entry = isFolder
    ? `${clean}/`
    : folderPrefix
      ? `${folderPrefix}/${clean}`
      : clean;
  setFolderStructure((prev) => (prev.trim() ? `${prev.trim()}\n${entry}` : entry));
  if (isFolder) setTargetFolder(clean);
  setNewEntryName('');
};
