use ring::{
    aead, digest,
    rand::{SecureRandom, SystemRandom},
};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

fn temporary(parent: &Path) -> Result<NamedTempFile> {
    tempfile::Builder::new()
        .prefix(".import-")
        .tempfile_in(parent)
        .map_err(|_| DISK)
}

pub fn sweep_temporary(parent: &Path) -> Result<()> {
    for entry in fs::read_dir(parent).map_err(|_| DISK)? {
        let entry = entry.map_err(|_| DISK)?;
        if !entry.file_name().to_string_lossy().starts_with(".import-") {
            continue;
        }
        let path = entry.path();
        if safe(&path)?
            && path.is_file()
            && path
                .metadata()
                .and_then(|m| m.modified())
                .map_err(|_| DISK)?
                .elapsed()
                .is_ok_and(|age| age.as_secs() > 86400)
        {
            fs::remove_file(path).map_err(|_| DISK)?;
        }
    }
    Ok(())
}
use uuid::Uuid;
use zeroize::Zeroizing;

pub type Result<T> = std::result::Result<T, &'static str>;
pub const DISK: &str = "storage";
pub const BAD: &str = "integrity";

pub fn safe(path: &Path) -> Result<bool> {
    let m = match path.symlink_metadata() {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(_) => return Err(DISK),
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return Err(DISK);
        }
    }
    if m.is_symlink() || !(m.is_file() || m.is_dir()) {
        return Err(DISK);
    }
    Ok(true)
}

pub fn dir(parent: &Path, child: &str) -> Result<PathBuf> {
    let p = parent.join(child);
    if !safe(&p)? {
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        if let Err(e) = builder.create(&p) {
            if e.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(DISK);
            }
        }
    }
    if !safe(&p)? || !p.is_dir() {
        return Err(DISK);
    }
    Ok(p)
}

pub fn scope(base: &Path, server: &str, user: &str) -> Result<PathBuf> {
    let name = hex::encode(digest::digest(
        &digest::SHA256,
        format!("{server}\n{user}").as_bytes(),
    ));
    dir(&dir(&dir(base, "resources")?, "accounts")?, &name)
}

pub fn object(root: &Path, hash: &str) -> Result<PathBuf> {
    if hash.len() != 64
        || !hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(BAD);
    }
    let path = dir(&dir(root, "objects")?, &hash[..2])?.join(hash);
    safe(&path)?;
    Ok(path)
}

pub fn copy_hash(mut input: File, mut out: impl Write, size: u64) -> Result<String> {
    let mut ctx = digest::Context::new(&digest::SHA256);
    let mut buf = [0; 65536];
    let mut total = 0;
    loop {
        let n = input.read(&mut buf).map_err(|_| DISK)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > size {
            return Err(BAD);
        }
        ctx.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|_| DISK)?;
    }
    if total != size {
        return Err(BAD);
    }
    Ok(hex::encode(ctx.finish()))
}

pub fn verify(path: &Path, hash: &str, size: u64) -> Result<bool> {
    if !safe(path)? {
        return Ok(false);
    }
    let file = File::open(path).map_err(|_| DISK)?;
    if file.metadata().map_err(|_| DISK)?.len() != size {
        return Err(BAD);
    }
    if copy_hash(file, std::io::sink(), size)? != hash {
        return Err(BAD);
    }
    Ok(true)
}

fn publish(tmp: NamedTempFile, path: &Path, hash: &str, size: u64) -> Result<()> {
    tmp.as_file().sync_all().map_err(|_| DISK)?;
    if tmp.persist_noclobber(path).is_err() && !verify(path, hash, size)? {
        return Err(DISK);
    }
    #[cfg(unix)]
    File::open(path.parent().ok_or(DISK)?)
        .and_then(|d| d.sync_all())
        .map_err(|_| DISK)?;
    Ok(())
}

pub fn import(root: &Path, source: &Path, max: u64) -> Result<serde_json::Value> {
    if !safe(source)? || !source.is_file() {
        return Err(DISK);
    }
    let meta = source.metadata().map_err(|_| DISK)?;
    let size = meta.len();
    if size == 0 || size > max {
        return Err("size");
    }
    let name = source.file_name().and_then(|x| x.to_str()).ok_or(DISK)?;
    let mut tmp = temporary(root)?;
    let hash = copy_hash(File::open(source).map_err(|_| DISK)?, &mut tmp, size)?;
    if !verify(source, &hash, size)?
        || source
            .metadata()
            .and_then(|m| m.modified())
            .map_err(|_| DISK)?
            != meta.modified().map_err(|_| DISK)?
    {
        return Err(BAD);
    }
    publish(tmp, &object(root, &hash)?, &hash, size)?;
    Ok(serde_json::json!({"name":name,"size":size,"mime":"application/octet-stream","sha256":hash}))
}

pub struct Format {
    pub id: Uuid,
    pub size: u64,
    pub chunk: u32,
    pub key: aead::LessSafeKey,
}

impl Format {
    pub fn new(id: Uuid, size: u64, chunk: u32, key: &str) -> Result<Self> {
        if size == 0
            || chunk == 0
            || chunk > 16 << 20
            || size.div_ceil(chunk as u64) > u32::MAX as u64
        {
            return Err(BAD);
        }
        let raw = Zeroizing::new(hex::decode(key).map_err(|_| BAD)?);
        let key = aead::LessSafeKey::new(
            aead::UnboundKey::new(&aead::AES_256_GCM, &raw).map_err(|_| BAD)?,
        );
        Ok(Self {
            id,
            size,
            chunk,
            key,
        })
    }
    pub fn count(&self) -> u32 {
        self.size.div_ceil(self.chunk as u64) as u32
    }
    pub fn offset(&self, i: u32) -> u64 {
        (self.chunk as u64 + 28) * i as u64
    }
    pub fn len(&self, i: u32) -> usize {
        (self.size - i as u64 * self.chunk as u64).min(self.chunk as u64) as usize
    }
    fn aad(&self, i: u32) -> aead::Aad<Vec<u8>> {
        let mut a = vec![1];
        a.extend(self.id.as_bytes());
        a.extend(i.to_be_bytes());
        a.extend(self.count().to_be_bytes());
        a.extend(self.size.to_be_bytes());
        a.extend(self.chunk.to_be_bytes());
        a.extend((self.len(i) as u32).to_be_bytes());
        aead::Aad::from(a)
    }
    fn seal(&self, i: u32, mut data: Vec<u8>, nonce: [u8; 12]) -> Result<Vec<u8>> {
        self.key
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                self.aad(i),
                &mut data,
            )
            .map_err(|_| BAD)?;
        let mut block = nonce.to_vec();
        block.extend(data);
        Ok(block)
    }
    pub fn open<'a>(&self, i: u32, block: &'a mut [u8]) -> Result<&'a mut [u8]> {
        if i >= self.count() || block.len() != self.len(i) + 28 {
            return Err(BAD);
        }
        let (iv, data) = block.split_at_mut(12);
        self.key
            .open_in_place(
                aead::Nonce::try_assume_unique_for_key(iv).map_err(|_| BAD)?,
                self.aad(i),
                data,
            )
            .map_err(|_| BAD)
    }
    pub fn stage(&self, source: &Path, hash: &str, path: &Path) -> Result<()> {
        if safe(path)? {
            return Ok(());
        }
        let mut file = File::open(source).map_err(|_| DISK)?;
        let mut tmp = temporary(path.parent().ok_or(DISK)?)?;
        let mut ctx = digest::Context::new(&digest::SHA256);
        let mut prefix = [0u8; 8];
        SystemRandom::new().fill(&mut prefix).map_err(|_| BAD)?;
        for i in 0..self.count() {
            let mut buf = vec![0; self.len(i)];
            file.read_exact(&mut buf).map_err(|_| DISK)?;
            ctx.update(&buf);
            let mut iv = [0; 12];
            iv[..8].copy_from_slice(&prefix);
            iv[8..].copy_from_slice(&i.to_be_bytes());
            tmp.write_all(&self.seal(i, buf, iv)?).map_err(|_| DISK)?;
        }
        if hex::encode(ctx.finish()) != hash {
            return Err(BAD);
        }
        tmp.as_file().sync_all().map_err(|_| DISK)?;
        tmp.persist_noclobber(path).map_err(|_| DISK)?;
        Ok(())
    }
    pub fn restore(&self, path: &Path, dest: &Path, hash: &str) -> Result<()> {
        let mut file = File::open(path).map_err(|_| DISK)?;
        let mut tmp = temporary(path.parent().ok_or(DISK)?)?;
        let mut ctx = digest::Context::new(&digest::SHA256);
        for i in 0..self.count() {
            let mut buf = vec![0; self.len(i) + 28];
            file.read_exact(&mut buf).map_err(|_| DISK)?;
            let plain = self.open(i, &mut buf)?;
            ctx.update(plain);
            tmp.write_all(plain).map_err(|_| DISK)?;
        }
        if hex::encode(ctx.finish()) != hash {
            return Err(BAD);
        }
        publish(tmp, dest, hash, self.size)
    }
}
