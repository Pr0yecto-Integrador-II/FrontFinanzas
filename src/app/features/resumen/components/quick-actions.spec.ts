import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { QuickActions } from './quick-actions';

describe('QuickActions', () => {
  let fixture: ComponentFixture<QuickActions>;
  const links = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('a')];

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    fixture = TestBed.createComponent(QuickActions);
    fixture.detectChanges();
  });

  it('ofrece los cinco accesos, todos como enlaces enfocables con texto', () => {
    expect(links().map((a) => a.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'south_west Nuevo gasto',
      'north_east Nuevo ingreso',
      'photo_camera Foto de la compra',
      'edit_note Foto de la libreta',
      'mic Dictar',
    ]);
    expect(links().every((a) => a.getAttribute('href')?.startsWith('/movimientos/nuevo'))).toBe(
      true,
    );
    expect(links().every((a) => a.tabIndex === 0)).toBe(true);
  });

  it('cada acceso lleva el tipo y la acción al formulario por la URL', () => {
    const router = TestBed.inject(Router);
    const urls = links().map((a) => a.getAttribute('href'));
    expect(urls).toEqual([
      '/movimientos/nuevo?tipo=expense',
      '/movimientos/nuevo?tipo=income',
      '/movimientos/nuevo?tipo=expense&accion=foto',
      '/movimientos/nuevo?tipo=expense&accion=libreta',
      '/movimientos/nuevo?accion=voz',
    ]);
    expect(router.parseUrl(urls[4] as string).queryParams).toEqual({ accion: 'voz' });
  });

  it('está dentro de una navegación con nombre accesible', () => {
    const nav = (fixture.nativeElement as HTMLElement).querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Accesos rápidos');
  });
});
