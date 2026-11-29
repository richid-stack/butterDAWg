// The sample libraries the user has added (folders on their computer). They are indexed and read where they are;
// nothing is copied. The list is kept in the app's data folder, and the page may read inside these folders and
// nowhere else outside the app (see resolveReadable in main.js).
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')

function createLibraryStore({ userData }) {
    const file = path.join(userData, 'libraries.json')
    let list = load()

    function load() {
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'))
            if (!Array.isArray(data)) return []
            return data
                .filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string' && typeof e.path === 'string')
                .map((e) => ({ id: e.id, name: e.name, path: e.path, bundle: e.bundle === true }))
        } catch {
            return []
        }
    }

    function save() {
        fs.mkdirSync(userData, { recursive: true })
        const temp = file + '.tmp'
        fs.writeFileSync(temp, JSON.stringify(list, null, 2))
        fs.renameSync(temp, file)
    }

    /** the libraries, each with whether its folder is still there */
    function all() {
        return list.map((e) => ({ ...e, missing: !fs.existsSync(e.path) }))
    }

    /** Adds a folder. It must be a real folder, and not the root of a drive or the whole home folder. */
    function add(dir) {
        const real = fs.realpathSync(dir)
        if (!fs.statSync(real).isDirectory()) throw new Error('that is not a folder')
        if (path.parse(real).root === real) throw new Error('choose a folder, not a whole drive')
        if (real === fs.realpathSync(os.homedir())) throw new Error('choose a folder inside your home folder, not the whole of it')
        const existing = list.find((e) => e.path === real)
        if (existing) return existing
        const entry = {
            id: crypto.createHash('sha1').update(real).digest('hex').slice(0, 10),
            name: path.basename(real),
            path: real,
            bundle: false,
        }
        list.push(entry)
        save()
        return entry
    }

    function remove(id) {
        const before = list.length
        list = list.filter((e) => e.id !== id)
        if (list.length !== before) save()
    }

    /** whether the library may be shipped inside the app (only ever set after the user confirmed they have the rights) */
    function setBundle(id, bundle) {
        const entry = list.find((e) => e.id === id)
        if (!entry) return
        entry.bundle = bundle === true
        save()
    }

    function roots() {
        return list.map((e) => e.path)
    }

    return { all, add, remove, setBundle, roots }
}

module.exports = { createLibraryStore }
