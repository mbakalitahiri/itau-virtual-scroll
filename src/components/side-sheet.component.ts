import {
  CdkVirtualScrollViewport,
  FixedSizeVirtualScrollStrategy,
  ScrollingModule,
  VIRTUAL_SCROLL_STRATEGY,
} from "@angular/cdk/scrolling"
import { CommonModule } from "@angular/common"
import {
  Component,
  EventEmitter,
  HostListener,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
} from "@angular/core"
import { FormsModule } from "@angular/forms"
import { Subject, debounceTime, distinctUntilChanged } from "rxjs"
import { Cuenta } from "../models/cuenta.model"
import { CuentasService } from "../services/cuentas.service"

@Component({
  selector: "app-side-sheet",
  standalone: true,
  imports: [CommonModule, FormsModule, ScrollingModule],
  providers: [
    {
      provide: VIRTUAL_SCROLL_STRATEGY,
      useValue: new FixedSizeVirtualScrollStrategy(72, 100, 200), // (itemHeight, minBuffer, maxBuffer)
    },
  ],
  template: `
    <div class="side-sheet" [class.open]="isOpen">
      <div class="side-sheet-header">
        <h2>Cuentas Bancarias</h2>
        <button class="close-btn" (click)="close()">×</button>
      </div>

      <div class="search-container">
        <input
          type="text"
          class="search-input"
          placeholder="Buscar por nombre, código o oficina..."
          [(ngModel)]="searchTerm"
          (ngModelChange)="onSearchChange($event)"
        />
        <div class="search-icon">🔍</div>
      </div>

      <div class="results-info">
        <span
          >{{ paginatedCuentas.length }} de {{ filteredCuentas.length }} |
          Página {{ currentPage }} de {{ totalPages }}</span
        >
        <span *ngIf="isFiltering" class="loading">Filtrando...</span>
      </div>

      <div class="cuenta-item select-all-item">
        <label for="select-all-checkbox" class="cuenta-content">
          <div class="cuenta-nombre" style="font-weight: 700; color: #2563eb;">
            Seleccionar todas las cuentas de esta página
          </div>
          <div class="cuenta-codigo">
            Afecta a las {{ paginatedCuentas.length }} cuentas visibles
          </div>
        </label>
        <div class="checkbox-container">
          <input
            type="checkbox"
            class="checkbox"
            id="select-all-checkbox"
            [checked]="isAllSelected()"
            (change)="toggleSelectAll($event)"
          />
        </div>
      </div>

      <cdk-virtual-scroll-viewport
        #viewport
        class="viewport"
        [itemSize]="itemHeight"
        [minBufferPx]="itemHeight * 5"
        [maxBufferPx]="itemHeight * 10"
      >
        <div
          *cdkVirtualFor="let cuenta of paginatedCuentas"
          class="cuenta-item"
          [class.selected]="cuenta.selected"
        >
          <label [for]="'checkbox-' + cuenta.id" class="cuenta-content">
            <div class="cuenta-header">
              <span class="cuenta-id">#{{ cuenta.id }}</span>
              <span class="cuenta-oficina">{{ cuenta.oficina }}</span>
            </div>

            <div class="cuenta-nombre">{{ cuenta.nombreCuenta }}</div>

            <div class="cuenta-codigo">
              {{ cuenta.codigoCuenta }}
            </div>
          </label>

          <div class="checkbox-container">
            <input
              type="checkbox"
              class="checkbox"
              [checked]="cuenta.selected"
              (change)="toggleSelection(cuenta)"
              [id]="'checkbox-' + cuenta.id"
            />
          </div>
        </div>
      </cdk-virtual-scroll-viewport>

      <div class="pagination-container">
        <button
          class="pagination-btn"
          [disabled]="currentPage === 1"
          (click)="previousPage()"
        >
          ← Anterior
        </button>
        <span class="page-info"
          >Página {{ currentPage }} de {{ totalPages }}</span
        >
        <button
          class="pagination-btn"
          [disabled]="currentPage === totalPages"
          (click)="nextPage()"
        >
          Siguiente →
        </button>
      </div>

      <div class="side-sheet-footer">
        <button class="btn-cancel" (click)="cancel()">Cancelar</button>
        <button
          class="btn-select"
          (click)="select()"
          [disabled]="selectedCount < 1"
        >
          Seleccionar ({{ selectedCount }})
        </button>
      </div>
    </div>
    <div class="overlay" [class.open]="isOpen" (click)="close()"></div>
  `,
  styleUrl: "./side-sheet.component.scss",
})
export class SideSheetComponent implements OnInit, OnDestroy {
  @ViewChild("viewport") viewport!: CdkVirtualScrollViewport
  @Output() cuentasSeleccionadas = new EventEmitter<Cuenta[]>()

  isOpen = true
  searchTerm = ""
  allCuentas: Cuenta[] = []
  filteredCuentas: Cuenta[] = []
  paginatedCuentas: Cuenta[] = []
  totalCuentas = 0
  isFiltering = false

  itemsPerPage = 10
  currentPage = 1
  itemHeight = 72

  private searchSubject = new Subject<string>()
  private worker?: Worker
  private resizeObserver?: ResizeObserver

  constructor(private cuentasService: CuentasService) {}

  ngOnInit(): void {
    this.allCuentas = this.cuentasService.getCuentas()
    this.filteredCuentas = this.allCuentas
    this.totalCuentas = this.allCuentas.length
    this.calculateDynamicItems()

    if (typeof Worker !== "undefined") {
      this.worker = new Worker(
        new URL("../workers/filter.worker", import.meta.url),
        { type: "module" },
      )

      this.worker.onmessage = ({ data }) => {
        this.filteredCuentas = data
        this.isFiltering = false
        this.currentPage = 1
        this.updatePagination()
        if (this.viewport) {
          this.viewport.scrollToIndex(0)
        }
      }
    }

    this.searchSubject
      .pipe(debounceTime(300), distinctUntilChanged())
      .subscribe((term) => {
        this.filterCuentas(term)
      })

    this.setupResizeObserver()
  }

  ngOnDestroy(): void {
    if (this.worker) {
      this.worker.terminate()
    }
    this.searchSubject.complete()
    if (this.resizeObserver) {
      this.resizeObserver.disconnect()
    }
  }

  @HostListener("window:resize")
  onWindowResize(): void {
    if (this.isOpen) {
      this.calculateDynamicItems()
    }
  }

  get totalPages(): number {
    return Math.ceil(this.filteredCuentas.length / this.itemsPerPage)
  }

  get selectedCount(): number {
    return this.allCuentas.filter((c) => c.selected).length
  }

  open(): void {
    this.isOpen = true
    setTimeout(() => {
      this.calculateDynamicItems()
    }, 100)
  }

  close(): void {
    this.isOpen = false
  }

  onSearchChange(term: string): void {
    this.searchSubject.next(term)
  }

  nextPage(): void {
    if (this.currentPage < this.totalPages) {
      this.currentPage++
      this.updatePagination()
      if (this.viewport) {
        this.viewport.scrollToIndex(0)
      }
    }
  }

  previousPage(): void {
    if (this.currentPage > 1) {
      this.currentPage--
      this.updatePagination()
      if (this.viewport) {
        this.viewport.scrollToIndex(0)
      }
    }
  }

  toggleSelection(cuenta: Cuenta): void {
    const originalCuenta = this.allCuentas.find((c) => c.id === cuenta.id)
    if (originalCuenta) {
      originalCuenta.selected = !originalCuenta.selected
    }
  }

  select(): void {
    const selected = this.allCuentas.filter((c) => c.selected)
    this.cuentasSeleccionadas.emit(selected)
    this.close()
  }

  cancel(): void {
    this.close()
  }

  private updatePagination(): void {
    const startIndex = (this.currentPage - 1) * this.itemsPerPage
    const endIndex = startIndex + this.itemsPerPage
    this.paginatedCuentas = this.filteredCuentas.slice(startIndex, endIndex)
  }

  private calculateDynamicItems(): void {
    const sideSheet = document.querySelector(".side-sheet") as HTMLElement
    if (!sideSheet) return

    const headerHeight = 60
    const searchHeight = 60
    const resultsHeight = 40
    const paginationHeight = 46
    const footerHeight = 52

    const availableHeight =
      window.innerHeight -
      (headerHeight +
        searchHeight +
        resultsHeight +
        paginationHeight +
        footerHeight)
    const calculatedItemHeight = Math.max(
      60,
      Math.min(80, Math.floor(availableHeight / 8)),
    )
    this.itemHeight = calculatedItemHeight
    this.itemsPerPage = Math.max(
      5,
      Math.floor(availableHeight / calculatedItemHeight),
    )
    this.currentPage = 1
    this.updatePagination()
  }

  private setupResizeObserver(): void {
    if (typeof ResizeObserver === "undefined") return

    const sideSheet = document.querySelector(".side-sheet")
    if (sideSheet) {
      this.resizeObserver = new ResizeObserver(() => {
        this.calculateDynamicItems()
      })
      this.resizeObserver.observe(sideSheet)
    }
  }

  onScrolledIndexChange(index: number): void {}

  private filterCuentas(term: string): void {
    this.isFiltering = true

    if (this.worker) {
      this.worker.postMessage({
        type: "filter",
        data: this.allCuentas,
        searchTerm: term,
      })
    } else {
      const searchTerm = term.toLowerCase().trim()
      this.filteredCuentas = searchTerm
        ? this.allCuentas.filter(
            (cuenta) =>
              cuenta.nombreCuenta.toLowerCase().includes(searchTerm) ||
              cuenta.codigoCuenta.toLowerCase().includes(searchTerm) ||
              cuenta.oficina.toLowerCase().includes(searchTerm),
          )
        : this.allCuentas
      this.isFiltering = false
      this.currentPage = 1
      this.updatePagination()
    }
  }
  // Comprueba si todas las cuentas de la página actual están seleccionadas
  isAllSelected(): boolean {
    if (this.paginatedCuentas.length === 0) return false
    return this.paginatedCuentas.every((cuenta) => cuenta.selected)
  }

  // Selecciona o deselecciona solo las cuentas del viewport (paginatedCuentas)
  toggleSelectAll(event: any): void {
    const isChecked = event.target.checked

    this.paginatedCuentas.forEach((cuenta) => {
      // Buscamos la cuenta en el array principal para mantener la referencia
      const original = this.allCuentas.find((c) => c.id === cuenta.id)
      if (original) {
        original.selected = isChecked
      }
      // También actualizamos la referencia local del slice
      cuenta.selected = isChecked
    })
  }
}
