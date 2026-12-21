import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
const repo=process.env.GITHUB_REPOSITORY?.split('/')[1]??''
const owner=process.env.GITHUB_REPOSITORY_OWNER??''
const pagesBase=repo.toLowerCase()===owner.toLowerCase()+'.github.io'?'/':'/'+repo+'/'
export default defineConfig({
  base:process.env.PAGES_BASE_PATH??(process.env.GITHUB_ACTIONS==='true'?pagesBase:'./'),
  plugins:[react()],
  resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}}
})
