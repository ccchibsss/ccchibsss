"""Reproducible synthetic export-memory probe. Run: python engine/tests/benchmark_export_memory.py [rows]."""
import pathlib,sys,tempfile,time,tracemalloc
ROOT=pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'engine'))
import uc_engine as E

count=int(sys.argv[1]) if len(sys.argv)>1 else 50000
with tempfile.TemporaryDirectory(prefix='uc-export-bench-') as tmp:
    E.DATA=pathlib.Path(tmp);E.DB_PATH=E.DATA/'bench.sqlite';conn=E.db()
    batch=[{'article':f'SKU{i:08d}','brand':'B','name':'Synthetic item','price':i+1,'cost':i/2,'oe_numbers':'OE-123;OE-456'} for i in range(count)]
    start=time.perf_counter();E.import_rows(conn,batch,'synthetic-benchmark');load=time.perf_counter()-start
    result={}
    def write_xlsx_formatted(stream):
        import shutil
        n=min(count,5000);columns=[list(c) for c in E.EXPORT_COLS]
        meta=[{'key':key,'width':14,'format':'General'} for key,_ in columns]
        sheets=[{'name':'All','indices':list(range(len(columns)))},{'name':'Small','indices':list(range(min(6,len(columns))))}]
        keys=[(f'SKU{i:08d}','B') for i in range(n)]
        with E.export_catalog_xlsx_sheets_file(conn,keys,columns,sheets,column_meta=meta,protect=True) as generated:
            shutil.copyfileobj(generated,stream,1024*1024)
    def write_xlsx(stream):
        with E.export_catalog_xlsx_file(conn) as generated:
            import shutil;shutil.copyfileobj(generated,stream,1024*1024)
    for fmt,fn in [('CSV',lambda f:E.export_catalog_csv_to_file(conn,f)),('XLSX',write_xlsx),('formatted-XLSX',write_xlsx_formatted)]:
        path=E.DATA/(fmt.lower()+'.bin');tracemalloc.start();start=time.perf_counter()
        with path.open('w+b') as stream:fn(stream)
        elapsed=time.perf_counter()-start;peak=tracemalloc.get_traced_memory()[1]/1024/1024;tracemalloc.stop()
        result[fmt]=(round(elapsed,2),round(peak,1),round(path.stat().st_size/1024/1024,2))
    print(f'rows={count:,} import={load:.2f}s CSV={result["CSV"][0]}s/{result["CSV"][1]}MiB_peak/{result["CSV"][2]}MiB_file XLSX={result["XLSX"][0]}s/{result["XLSX"][1]}MiB_peak/{result["XLSX"][2]}MiB_file formatted-XLSX-rows={min(count,5000):,} {result["formatted-XLSX"][0]}s/{result["formatted-XLSX"][1]}MiB_peak/{result["formatted-XLSX"][2]}MiB_file')
    conn.close()
